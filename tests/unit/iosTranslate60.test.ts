/**
 * TRACE 6.0 (iOS M3b): the app's translation path end to end in Node — a
 * synthetic paper through the shared structure pipeline, the plugin's
 * TranslationManager and request path (src/web/translateSession.ts), the
 * "ollama" provider against scripts/ios/mock-server.mjs. The platform's HTTP
 * is fetch here; in the app it is URLSession behind the same interface.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setPlatform, type Platform } from '../../src/platform';
import { createTranslation } from '../../src/web/translateSession';
import { readDocumentEdges, readDocumentImages, readDocumentSpans, structureDocumentSpans, type PdfjsDocument } from '../../src/reader/pdfDocumentStructure';
import type { PageStructure } from '../../src/reader/pagePipeline';
import type { PageTranslationState } from '../../src/translation/translationManager';

const PDFJS = 'pdfjs-dist/legacy/build/pdf.mjs';
type Pdfjs = { getDocument(o: unknown): { promise: Promise<unknown> }; OPS: Record<string, number> };

async function structuredSample(): Promise<PageStructure[]> {
	const file = join(mkdtempSync(join(tmpdir(), 'pm-tr-')), 'sample.pdf');
	execFileSync(process.execPath, [resolve('scripts/ios/sample-pdf.mjs'), file]);
	const { getDocument, OPS } = (await import(PDFJS)) as Pdfjs;
	const dist = resolve('node_modules/pdfjs-dist');
	const pdf =
		(await getDocument({
			data: new Uint8Array(readFileSync(file)),
			isEvalSupported: false,
			cMapUrl: join(dist, 'cmaps') + '/',
			cMapPacked: true,
			standardFontDataUrl: join(dist, 'standard_fonts') + '/',
			verbosity: 0
		}).promise) as PdfjsDocument;
	const spans = await readDocumentSpans('sample', pdf);
	spans.edges = await readDocumentEdges(pdf, OPS);
	spans.images = await readDocumentImages(pdf, OPS);
	const pages: PageStructure[] = [];
	structureDocumentSpans(spans, (_r, i, result) => (pages[i] = result));
	return pages;
}

function testPlatform(port: number): Platform {
	const prefs = new Map<string, unknown>([
		['bilingualReader.provider', 'ollama'],
		['bilingualReader.providerProfiles', JSON.stringify({ ollama: { apiBaseUrl: `http://127.0.0.1:${port}`, model: 'mock' } })],
		['bilingualReader.sourceLanguage', 'en'],
		['bilingualReader.targetLanguage', 'zh-CN']
	]);
	return {
		id: 'test',
		prefs: {
			get: k => prefs.get(k),
			set: (k, v) => void prefs.set(k, v),
			clear: k => void prefs.delete(k),
			observe: () => Symbol('o'),
			unobserve: () => {}
		},
		log: { error: () => {}, debug: () => {} },
		secrets: { search: async () => [], add: async () => {}, modify: () => {}, remove: () => {} },
		http: {
			async request(method, url, init) {
				const r = await fetch(url, { method, headers: init.headers, body: init.body ?? undefined, signal: init.signal });
				return { status: r.status, text: await r.text(), finalURL: r.url };
			}
		},
		ui: undefined as never,
		files: undefined as never,
		paths: undefined as never
	};
}

test('a page is translated in the app path: structure, manager, provider, mock model', async () => {
	const port = 8790 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	setPlatform(testPlatform(port));
	try {
		const pages = await structuredSample();
		const states: PageTranslationState[] = [];
		const done = new Promise<PageTranslationState>((resolveDone, reject) => {
			const manager = createTranslation({
				pageCount: pages.length,
				title: 'sample',
				blocksFor: async i => pages[i]!.blocks,
				onPage: state => {
					states.push(state);
					if (state.status === 'done') resolveDone(state);
					if (state.status === 'error') reject(new Error(`page error: ${state.error?.code} ${state.error?.message}`));
				}
			});
			void manager.ensurePage(0, 0, { foreground: true });
		});
		const state = await Promise.race([done, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 60000))]);
		const prose = pages[0]!.blocks.filter(b => b.type === 'paragraph' || b.type === 'heading');
		assert.ok(state.translations.size >= prose.length, `${state.translations.size} of ${prose.length} prose blocks translated`);
		const heading = pages[0]!.blocks.find(b => b.type === 'heading' && /^1\. Introduction/.test(b.sourceText))!;
		assert.match(state.translations.get(heading.id)!, /^1\. \u8bcd/, 'the stand-in translation, numbering kept');
		const stats = JSON.parse(execFileSync('curl', ['-s', `http://127.0.0.1:${port}/stats`]).toString()) as { chat: number; blocks: number };
		assert.ok(stats.chat >= 1, 'the mock model was asked');
	}
	finally {
		setPlatform(null);
		server.kill();
	}
});
