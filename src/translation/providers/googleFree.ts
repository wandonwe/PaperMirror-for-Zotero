/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 * Ported from old-immersive-translate (https://github.com/immersive-translate/old-immersive-translate) and changed since. */
/**
 * Free Google Translate engine (no API key), ported from
 * old-immersive-translate's googleService:
 *   POST https://translate.googleapis.com/translate_a/t
 *        ?anno=3&client=te&v=1.0&format=html&sl=<sl>&tl=<tl>&tk=<tk>
 *   body: &q=<escaped>&q=<escaped>…   (one q per block; response array is
 *   aligned with q order)
 *
 * tk is calcGoogleTk over the concatenation of the exact q strings sent.
 * Note: this endpoint may be unreachable from mainland China; Bing Free is
 * provided for that case.
 */

import type { ProviderSettings, TranslationRequest, TranslationResponse, ValidationResult } from 'trace-pdf/types/models';
import { EngineError } from 'trace-pdf/types/models';
import { calcGoogleTk, cleanGoogleAnnotatedText, escapeHTML, joinTranslatedParts, mapGoogleLang, runPool, splitLongText } from './freeEngineUtils';
import { requestJSON } from 'trace-pdf/translate/providers/httpClient';
import type { TranslateOptions, TranslationProvider } from 'trace-pdf/translate/providers/types';

const BASE = 'https://translate.googleapis.com';
const PATH = '/translate_a/t?anno=3&client=te&v=1.0&format=html';
/** Per-POST budget, matching old-immersive-translate's request splitting. */
const BATCH_CHAR_LIMIT = 1600;

interface Piece {
	blockId: string;
	pieceIndex: number;
	q: string; // escaped text actually sent
	/** Paragraph-break marker: reassembled as \n\n, never sent upstream. */
	br?: boolean;
}

function buildPieces(blocks: TranslationRequest['blocks']): Piece[] {
	const pieces: Piece[] = [];
	for (const block of blocks) {
		// Split at paragraph boundaries FIRST (a region block carries its
		// Background/Methods structure as \n\n), then at the length cap.
		let pieceIndex = 0;
		for (const paragraph of block.text.split(/\n{2,}/)) {
			for (const part of splitLongText(paragraph, BATCH_CHAR_LIMIT)) {
				pieces.push({ blockId: block.id, pieceIndex: pieceIndex++, q: escapeHTML(part) });
			}
			pieces.push({ blockId: block.id, pieceIndex: pieceIndex++, q: '', br: true });
		}
		pieces.pop(); // no break after the last paragraph
	}
	return pieces;
}

function batchPieces(pieces: Piece[]): Piece[][] {
	const batches: Piece[][] = [];
	let current: Piece[] = [];
	let size = 0;
	for (const piece of pieces) {
		if (current.length && size + piece.q.length > BATCH_CHAR_LIMIT) {
			batches.push(current);
			current = [];
			size = 0;
		}
		current.push(piece);
		size += piece.q.length;
	}
	if (current.length) {
		batches.push(current);
	}
	return batches;
}

/** Response entries: string | [text] | [text, detectedLang]. */
export function parseGoogleEntries(json: unknown, expected: number): string[] {
	let entries: unknown[];
	if (typeof json === 'string') {
		entries = [json];
	}
	else if (Array.isArray(json)) {
		// A single-q request may return ["text"] or [["text","lang"]]
		entries = json;
		if (expected === 1 && entries.length !== 1) {
			entries = [json];
		}
	}
	else {
		throw new EngineError('BAD_RESPONSE', 'Unexpected Google response shape.');
	}
	if (entries.length !== expected) {
		throw new EngineError('BAD_RESPONSE', `Google returned ${entries.length} results for ${expected} inputs.`);
	}
	return entries.map((entry) => {
		if (typeof entry === 'string') {
			return entry;
		}
		if (Array.isArray(entry) && typeof entry[0] === 'string') {
			return entry[0];
		}
		throw new EngineError('BAD_RESPONSE', 'Unexpected Google response entry.');
	});
}

async function translateBatch(
	batch: Piece[],
	sl: string,
	tl: string,
	settings: ProviderSettings,
	signal: AbortSignal | undefined
): Promise<Map<string, string[]>> {
	const sendable = batch.filter(p => !p.br);
	const byBlock = new Map<string, string[]>();
	if (sendable.length) {
		const tk = calcGoogleTk(sendable.map(p => p.q).join(''));
		const base = (settings.apiBaseURL || BASE).replace(/\/+$/, '');
		const url = `${base}${PATH}&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&tk=${tk}`;
		const rawBody = sendable.map(p => `&q=${encodeURIComponent(p.q)}`).join('');
		const { json } = await requestJSON(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			rawBody,
			timeoutMs: settings.timeoutMs,
			signal
		});
		const texts = parseGoogleEntries(json, sendable.length);
		sendable.forEach((piece, i) => {
			const cleaned = cleanGoogleAnnotatedText(texts[i] ?? '');
			const list = byBlock.get(piece.blockId) ?? [];
			list[piece.pieceIndex] = cleaned;
			byBlock.set(piece.blockId, list);
		});
	}
	for (const piece of batch) {
		if (piece.br) {
			const list = byBlock.get(piece.blockId) ?? [];
			list[piece.pieceIndex] = '\n\n';
			byBlock.set(piece.blockId, list);
		}
	}
	return byBlock;
}

export const googleFreeProvider: TranslationProvider = {
	id: 'google-free',
	displayName: 'Google Translate',
	defaultBaseURL: BASE,
	defaultModel: '',
	requiresApiKey: false,

	async validateConfiguration(settings: ProviderSettings): Promise<ValidationResult> {
		try {
			const started = Date.now();
			const result = await translateBatch([{ blockId: 't', pieceIndex: 0, q: escapeHTML('Hello world') }], 'en', 'zh-CN', settings, undefined);
			const text = result.get('t')?.[0] ?? '';
			return { ok: text.length > 0, httpStatus: 200, modelAvailable: true, elapsedMs: Date.now() - started };
		}
		catch (e) {
			const err = e instanceof EngineError ? e : new EngineError('UNKNOWN', String(e));
			return { ok: false, message: err.code, httpStatus: err.httpStatus };
		}
	},

	async translate(request: TranslationRequest, settings: ProviderSettings, options: TranslateOptions): Promise<TranslationResponse> {
		const sl = mapGoogleLang(request.sourceLanguage || 'auto');
		const tl = mapGoogleLang(request.targetLanguage);
		const pieces = buildPieces(request.blocks);
		const merged = new Map<string, string[]>();
		// Batches are independent (each carries its own tk) — run them through
		// a small pool instead of one-after-another.
		const results = await runPool(batchPieces(pieces), 3, async (batch) => {
			if (options.signal?.aborted) {
				throw new EngineError('CANCELLED', 'Cancelled.');
			}
			return translateBatch(batch, sl, tl, settings, options.signal);
		});
		for (const result of results) {
			for (const [blockId, parts] of result) {
				const list = merged.get(blockId) ?? [];
				parts.forEach((part, i) => {
					if (part !== undefined) {
						list[i] = part;
					}
				});
				merged.set(blockId, list);
			}
		}
		return {
			translations: request.blocks.filter(b => merged.has(b.id)).map(b => ({
				id: b.id,
				// P3 (2.0.10): CJK 目标语言空串拼接,切点不再留句中空格。
				translatedText: joinTranslatedParts(merged.get(b.id) ?? [], tl).replace(/\s*\n\n\s*/g, '\n\n').trim()
			}))
		};
	}
};
