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
import { applyAppLocale } from './locale';
import { listenForTaps, type TapMessage } from './blockTap';
import { buildStrictPage } from '../ui/strictPageReplacement';
import { displayTranslations, type PageTranslationState } from '../translation/translationManager';
import { createTranslation, providerId } from './translateSession';
import { placePage } from './placement';
import { getPref } from '../utils/prefs';
import type { PageStructure } from '../reader/pagePipeline';
import type { PdfRect } from '../reader/imageObstacles';
import { readDocumentEdges, readDocumentImages, readDocumentSpans, structureDocumentSpans, type PdfjsDocument } from '../reader/pdfDocumentStructure';

type Message =
	| { type: 'opened'; pages: number }
	| { type: 'rendered'; page: number }
	| { type: 'page'; page: number }
	| { type: 'structure'; blocks: number[]; types: Record<string, number>; ms: number }
	| { type: 'selftest'; results: Record<string, string> }
	| { type: 'translation'; page: number; status: string; translated: number; blocks: number; error?: string }
	| {
		type: 'overlay';
		page: number;
		replaceable: number;
		committed: number;
		abandoned: number;
		ms: number;
		compressRequests: number;
		compressedBlocks: number;
		cached: boolean;
	}
	| TapMessage
	| { type: 'probe'; [k: string]: unknown }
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
	const slots: Slot[] = [];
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
		el.style.position = 'relative';
	}
	const draw = (slot: Slot): Promise<void> => (slot.drawing ??= drawSlot(slot));
	const drawSlot = async (slot: Slot): Promise<void> => {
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
			slot.canvas = canvas;
			slot.viewport = viewport;
			post({ type: 'rendered', page: slot.page });
		} catch (e) {
			slot.drawn = false;
			slot.drawing = undefined;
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
	const structured = new Promise<Structured>((resolve, reject) => {
		window.setTimeout(() => structure(pdf).then(resolve, reject), 300);
	});
	structured.catch(e => post({ type: 'error', message: `structure: ${String((e as Error)?.message ?? e)}` }));
	// M3b: translation on request (the app's Translate button), laid over the page.
	// M3c: "translate while reading" (the plugin's autoPrefetch): the page in view, then the next ones.
	const auto = getPref<boolean>('autoPrefetch', true);
	const fromCache = new Set<number>();
	const manager = createTranslation({
		docKey: pdf.fingerprints?.[0] ?? `pages-${pdf.numPages}`,
		prefetch: auto,
		pageCount: pdf.numPages,
		title: String(((await pdf.getMetadata().catch(() => null))?.info as { Title?: string } | undefined)?.Title ?? ''),
		blocksFor: async pageIndex => (await structured).pages[pageIndex]?.blocks ?? [],
		onPage: state => {
			if (state.fromCache) fromCache.add(state.pageIndex);
			post({
				type: 'translation',
				page: state.pageIndex + 1,
				status: state.status,
				translated: state.translations.size,
				blocks: state.blocks.length,
				...(state.error ? { error: state.error.code } : {})
			});
			if (state.status === 'done' && state.translations.size) void overlay(state);
		}
	});
	let tapPage = Number(new URLSearchParams(location.hash.slice(1)).get('tapblock')) || 0;
	// M4c: a tap on a paragraph shows its original in place and in the app's sheet.
	const shownStates = new Map<number, PageTranslationState>();
	const unpeek = listenForTaps(root, (pageIndex, id) => {
		const block = shownStates.get(pageIndex)?.blocks.find(b => b.id === id);
		return block ? { text: block.sourceText, type: block.type } : undefined;
	}, post);
	const overlay = async (state: PageTranslationState): Promise<void> => {
		shownStates.set(state.pageIndex, state);
		const slot = slots[state.pageIndex];
		if (!slot) return;
		await draw(slot);
		if (!slot.canvas || !slot.viewport) return;
		const started = performance.now(), viewport = slot.viewport;
		const images = (await structured).images[state.pageIndex];
		const built = buildStrictPage(document, {
			blocks: state.blocks,
			translations: displayTranslations(state),
			pageIndex: state.pageIndex,
			render: {
				canvas: slot.canvas,
				viewportWidth: viewport.width,
				viewportHeight: viewport.height,
				scale: viewport.scale,
				toViewport: (x, y) => viewport.convertToViewportPoint(x, y) as [number, number]
			},
			imageRectsPdf: images,
			final: true
		});
		if (!built) return;
		built.element.style.position = 'absolute';
		built.element.style.left = '0';
		built.element.style.top = '0';
		slot.el.querySelector('.pm-repage')?.remove();
		slot.el.appendChild(built.element);
		// M3c: the plugin's order — widen, shrink, ask for a shorter text (two rounds), else keep the original.
		const element = built.element;
		const stats = await placePage(element, state.pageIndex, manager, providerId(), () => element.isConnected);
		if (!stats) return;
		post({ type: 'overlay', page: state.pageIndex + 1, ...stats, ms: Math.round(performance.now() - started), cached: fromCache.has(state.pageIndex) });
		// CI (M4c): `tapblock=N` taps the middle of page N's first placed paragraph, as a finger would.
		if (tapPage === state.pageIndex + 1) {
			tapPage = 0;
			const node = [...element.querySelectorAll<HTMLElement>('[data-pm-block][data-pm-type="paragraph"]')].find(n => !n.hasAttribute('data-pm-unfit'));
			if (node) {
				node.scrollIntoView({ block: 'center' });
				await new Promise(r => setTimeout(r, 300));
				const r = node.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
				const target = document.elementFromPoint(x, y);
				post({
					type: 'probe',
					found: true,
					id: node.getAttribute('data-pm-block'),
					known: !!state.blocks.find(b => b.id === node.getAttribute('data-pm-block')),
					target: target ? `${target.tagName}.${target.className}` : 'none',
					inPage: !!target?.closest('.pm-repage')
				});
				target?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
			}
			else post({ type: 'probe', found: false, nodes: element.querySelectorAll('[data-pm-block]').length });
		}
	};
	// M3c: translating while reading follows the page in view — once the reader
	// has asked for a translation in this paper (opening one costs nothing).
	let reading = false;
	const start = (page: number): void => {
		reading = auto;
		void structured.then(() => manager.ensurePage(page - 1, 0, { foreground: true }));
	};
	if (auto) {
		let last = 0;
		window.addEventListener('scroll', () => {
			if (reading && current && current !== last) {
				last = current;
				void structured.then(() => manager.ensurePage(current - 1, 0, { foreground: true }));
			}
		}, { passive: true });
	}
	// CI: translate=<page> in the hash translates that page once its structure is known.
	const asked = Number(new URLSearchParams(location.hash.slice(1)).get('translate'));
	if (asked > 0) start(asked);
	(window as unknown as { PaperMirrorReader: unknown }).PaperMirrorReader = {
		/** Translates a page (1-based; default: the one in view). */
		translate: (page?: number) => start(page ?? (current || 1)),
		/** M4c: the sheet closed — the tapped paragraph shows its translation again. */
		unpeek
	};
	return pdf;
}

interface Slot {
	el: HTMLElement;
	page: number;
	drawn: boolean;
	drawing?: Promise<void>;
	canvas?: HTMLCanvasElement;
	viewport?: { width: number; height: number; scale: number; convertToViewportPoint(x: number, y: number): number[] };
}
interface Structured {
	pages: PageStructure[];
	images: PdfRect[][];
}

/** Blocks per page and per type, as the plugin's pipeline finds them; the pages' structures for translation. */
export async function structure(pdf: PDFDocumentProxy): Promise<Structured> {
	const started = performance.now();
	const doc = pdf as unknown as PdfjsDocument, ops = OPS as unknown as Record<string, number>;
	const spans = await readDocumentSpans('doc', doc);
	spans.edges = await readDocumentEdges(doc, ops);
	spans.images = await readDocumentImages(doc, ops);
	const blocks: number[] = [], types: Record<string, number> = {}, pages: PageStructure[] = [];
	structureDocumentSpans(spans, (_runs, pageIndex, result) => {
		pages[pageIndex] = result;
		blocks[pageIndex] = result.blocks.length;
		for (const b of result.blocks) types[b.type] = (types[b.type] ?? 0) + 1;
	});
	post({ type: 'structure', blocks, types, ms: Math.round(performance.now() - started) });
	return { pages, images: spans.images };
}

function start(): void {
	// M3a: the app's platform (prefs, Keychain, URLSession, files), before any core code runs.
	const boot = (window as unknown as { __pmBoot?: Boot }).__pmBoot;
	if (boot) setPlatform(iosPlatform(boot));
	// M4b: the page's own strings in the app's language (a browser: its own).
	applyAppLocale(boot?.locale ?? navigator.language);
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
