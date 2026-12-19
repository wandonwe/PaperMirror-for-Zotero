/**
 * TRACE 6.0 (iOS M2a): the reader page of the iOS app's WKWebView. PDF.js
 * draws the pages, one under the other at the width of the screen, each only
 * when it comes near the view. The app loads
 *   pm://app/reader.html#doc=<url of the PDF>
 * and hears back through window.webkit.messageHandlers.pm:
 *   { type: 'opened', pages } · { type: 'rendered', page } · { type: 'page', page } · { type: 'error', message }
 *   { type: 'structure', blocks: [per page], types, ms } (M2b)
 * M2b: once the pages are placed, the whole document goes through the plugin's
 * structure pipeline (src/reader/pdfDocumentStructure.ts, shared with the
 * corpus tools), so the app finds the blocks the corpus measures.
 * Translation and the overlay come with M3.
 */
import { getDocument, GlobalWorkerOptions, OPS, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { setPlatform } from '../platform';
import { iosPlatform, type Boot } from './iosPlatform';
import { selfTest } from './selfTest';
import { readDocumentEdges, readDocumentImages, readDocumentSpans, structureDocumentSpans, type PdfjsDocument } from '../reader/pdfDocumentStructure';

type Message =
	| { type: 'opened'; pages: number }
	| { type: 'rendered'; page: number }
	| { type: 'page'; page: number }
	| { type: 'structure'; blocks: number[]; types: Record<string, number>; ms: number }
	| { type: 'selftest'; results: Record<string, string> }
	| { type: 'error'; message: string };

function post(message: Message): void {
	const handler = (window as unknown as { webkit?: { messageHandlers?: { pm?: { postMessage(m: unknown): void } } } }).webkit?.messageHandlers?.pm;
	if (handler) handler.postMessage(message);
	else console.log('pm', JSON.stringify(message));
}

/** Pages are drawn when within this many screen heights of the view. */
const NEAR = 1.5;
/** Gap between pages, CSS px. */
const GAP = 8;

export async function openDocument(url: string, root: HTMLElement): Promise<PDFDocumentProxy> {
	GlobalWorkerOptions.workerSrc = 'pdf.worker.min.mjs';
	// CJK encodings and the 14 standard fonts come with the app (Web/cmaps, Web/standard_fonts).
	const pdf = await getDocument({ url, isEvalSupported: false, cMapUrl: 'cmaps/', cMapPacked: true, standardFontDataUrl: 'standard_fonts/' }).promise;
	post({ type: 'opened', pages: pdf.numPages });
	const width = root.clientWidth || window.innerWidth;
	const ratio = Math.max(1, window.devicePixelRatio || 1);
	const slots: { el: HTMLElement; page: number; drawn: boolean }[] = [];
	// Every page gets its place first (sized from page 1, corrected when drawn), so scrolling is stable.
	const first = await pdf.getPage(1);
	const base = first.getViewport({ scale: 1 });
	for (let i = 1; i <= pdf.numPages; i++) {
		const el = document.createElement('div');
		el.className = 'pm-ios-page';
		el.setAttribute('data-page', String(i));
		el.style.height = `${Math.round((width / base.width) * base.height)}px`;
		el.style.marginBottom = `${GAP}px`;
		root.appendChild(el);
		slots.push({ el, page: i, drawn: false });
	}
	const draw = async (slot: { el: HTMLElement; page: number; drawn: boolean }): Promise<void> => {
		if (slot.drawn) return;
		slot.drawn = true;
		try {
			const page = await pdf.getPage(slot.page);
			const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
			const canvas = document.createElement('canvas');
			canvas.width = Math.floor(viewport.width * ratio);
			canvas.height = Math.floor(viewport.height * ratio);
			canvas.style.width = `${viewport.width}px`;
			canvas.style.height = `${viewport.height}px`;
			slot.el.style.height = `${viewport.height}px`;
			slot.el.replaceChildren(canvas);
			await page.render({ canvasContext: canvas.getContext('2d')!, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
			post({ type: 'rendered', page: slot.page });
		} catch (e) {
			slot.drawn = false;
			post({ type: 'error', message: `page ${slot.page}: ${String((e as Error)?.message ?? e)}` });
		}
	};
	let current = 0;
	const update = (): void => {
		const top = window.scrollY, bottom = top + window.innerHeight, margin = window.innerHeight * NEAR;
		for (const slot of slots) {
			const r = slot.el.offsetTop, h = slot.el.offsetHeight;
			if (r + h >= top - margin && r <= bottom + margin) void draw(slot);
		}
		const middle = top + window.innerHeight / 2;
		const at = slots.find(s => s.el.offsetTop + s.el.offsetHeight + GAP > middle)?.page ?? 1;
		if (at !== current) post({ type: 'page', page: current = at });
	};
	window.addEventListener('scroll', update, { passive: true });
	window.addEventListener('resize', update);
	update();
	// M2b: the structure, after the first pages are drawn (it reads every page's text and drawing).
	window.setTimeout(() => {
		structure(pdf).catch(e => post({ type: 'error', message: `structure: ${String((e as Error)?.message ?? e)}` }));
	}, 300);
	return pdf;
}

/** Blocks per page and per type, as the plugin's pipeline finds them. */
export async function structure(pdf: PDFDocumentProxy): Promise<void> {
	const started = performance.now();
	const doc = pdf as unknown as PdfjsDocument, ops = OPS as unknown as Record<string, number>;
	const spans = await readDocumentSpans('doc', doc);
	spans.edges = await readDocumentEdges(doc, ops);
	spans.images = await readDocumentImages(doc, ops);
	const blocks: number[] = [], types: Record<string, number> = {};
	structureDocumentSpans(spans, (_runs, pageIndex, result) => {
		blocks[pageIndex] = result.blocks.length;
		for (const b of result.blocks) types[b.type] = (types[b.type] ?? 0) + 1;
	});
	post({ type: 'structure', blocks, types, ms: Math.round(performance.now() - started) });
}

function start(): void {
	// M3a: the app's platform (prefs, Keychain, URLSession, files), before any core code runs.
	const boot = (window as unknown as { __pmBoot?: Boot }).__pmBoot;
	if (boot) setPlatform(iosPlatform(boot));
	const params = new URLSearchParams(location.hash.slice(1));
	const mock = params.get('selftest');
	if (boot && mock) {
		selfTest(mock).then(results => post({ type: 'selftest', results }), e => post({ type: 'error', message: `selftest: ${String(e)}` }));
	}
	const doc = params.get('doc');
	const root = document.getElementById('pages');
	if (!doc || !root) {
		post({ type: 'error', message: 'no document' });
		return;
	}
	openDocument(doc, root).catch(e => post({ type: 'error', message: String((e as Error)?.message ?? e) }));
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
