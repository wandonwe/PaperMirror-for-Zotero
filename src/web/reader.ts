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
import { type ContentsItem, contentsOf, oneLine, outlineBlocks, readable, type WordCases, wordsOf } from './contents';
import { parseStyledSegments } from '../reader/styleRuns';
import { pageAt, readingLine, scrollAfterResize, scrollForInset } from './pageAt';
import { EnginePool, parseEngines } from './enginePool';
import { type Extent, extentOf, fitForPage, type PageFit, union, WHOLE_PAGE } from './pageFit';
import { getApiKey } from '../security/credentialStore';
import { getDocument, GlobalWorkerOptions, OPS, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { setPlatform } from '../platform';
import { iosPlatform, type Boot } from './iosPlatform';
import { selfTest } from './selfTest';
import { applyAppLocale } from './locale';
import { listenForTaps, ownerBlock, pdfAreas, type TapMessage } from './blockTap';
import { buildStrictPage } from '../ui/strictPageReplacement';
import { runningHeads } from './articleOrder';
import { captionOf, type FigureItem, figureIndex, mentionsOf } from './figureIndex';
import { PaperSearch, type SearchBlock, type SearchHit } from './search';
import { displayTranslations, type PageTranslationState } from '../translation/translationManager';
import { cacheFolder, createTranslation, providerId } from './translateSession';
import { placePage } from './placement';
import { getPref } from '../utils/prefs';
import type { PageStructure } from '../reader/pagePipeline';
import type { PdfRect } from '../reader/imageObstacles';
import { readDocumentOnce, structureDocumentSpans, type PdfjsDocument } from '../reader/pdfDocumentStructure';
import { structureOptions } from './structureOptions';
import { DemoPaper } from './demo';
import { figuresOf, type PageFigures, shieldFigures, unshield } from './quietPaper';
import { explainPassage, explanationTarget, exportTranslatedPdf } from './readerActions';
import { meaningfulTitle, paperTitle, titleBlocks } from './paperTitle';
import { platform } from '../platform';
import { runProbe, type Probe } from './probe';
import { readPage } from './readAhead';
import { WholePaper } from './wholePaper';
import { articleOf, type PageSource, type PdfBox } from './article';
import { ArticleView, entriesOf, missingBlocks } from './articleView';
import { continuityLinks } from '../translation/sourceContinuity';

type Message =
	| { type: 'opened'; pages: number }
	| { type: 'rendered'; page: number }
	| { type: 'page'; page: number }
	| { type: 'structure'; blocks: number[]; types: Record<string, number>; ms: number; refine?: string; readMs?: number }
	| { type: 'selftest'; results: Record<string, string> }
	| { type: 'translation'; page: number; status: string; translated: number; blocks: number; error?: string }
	/** The service is busy or out of reach; the page is asked for again after a wait. */
	| { type: 'waiting'; page: number; waiting: string }
	| {
		type: 'overlay';
		page: number;
		replaceable: number;
		committed: number;
		abandoned: number;
		/** Paragraphs the service returned nothing for: not among `replaceable`. */
		untranslated: number;
		tableFailed: number;
		ms: number;
		compressRequests: number;
		compressedBlocks: number;
		cached: boolean;
	}
	| TapMessage
	/** The page itself went from one view to the other ("on the page" under a paragraph). */
	| { type: 'view'; view: 'text' | 'page' }
	| { type: 'relayout'; width: number }
	| { type: 'scrolltest' | 'resizetest'; [k: string]: unknown }
	| { type: 'probe'; ok: boolean; ms: number; httpStatus?: number; code?: string; message?: string }
	| { type: 'chrome'; hidden: boolean; why?: string; top?: number; dy?: number }
	/** The paragraphs that had not come, asked for again. */
	| { type: 'retried'; page: number; asked: number; came: number }
	| { type: 'whole'; done: number; total: number; failed: number; page: number; running: boolean }
	| { type: 'position'; page: number; fraction: number }
	/** The figures of a page on the quiet paper, in PDF space: they keep their colours. */
	| { type: 'figures'; page: number; boxes: number[][] }
	| { type: 'haptic' }
	| { type: 'looktest' | 'texttest'; [k: string]: unknown }
	| { type: 'zoom'; x: number; y: number; width: number; height: number }
	| { type: 'title'; title: string }
	/** The title, translated with the first page. */
	| { type: 'titleText'; text: string }
	| { type: 'contents'; items: ContentsItem[] }
	/** The PDF's own outline, as asked for: its titles to read, and their translations. */
	| { type: 'outline'; items: { title: string; translation?: string }[] }
	/** The figures and tables of the paper. */
	| { type: 'figureIndex'; items: (FigureItem & { translation?: string })[] }
	/** What was found; `reading`: translations of earlier sessions are still being read in. */
	| { type: 'found'; query: string; hits: SearchHit[]; total: number; reading: boolean; translated: number }
	/** A paragraph jumped to: marked for a moment, on the printed leaf too. */
	| { type: 'flash'; page: number; pdfRects: number[][] }
	| { type: 'explanation'; id: string; sections?: { label: string; text: string }[]; error?: string }
	| { type: 'retranslated'; id: string; ok: boolean }
	| { type: 'exported'; path?: string; pages?: number; total?: number; kept?: number; error?: string }
	/** iCloud: the page cache's folder for this paper. */
	| { type: 'cache'; dir: string }
	| { type: 'error'; message: string };

/** The size of the reading view's text, CSS px. */
function setTextSize(px: number): void {
	document.documentElement.style.setProperty('--pm-text', `${Math.min(40, Math.max(13, px))}px`);
}

/** Books-B: the paper's colour; anything unknown is the page as printed. */
function setPaper(name: string): void {
	if (name === 'cotton' || name === 'warm' || name === 'quiet') document.documentElement.setAttribute('data-pm-paper', name);
	else document.documentElement.removeAttribute('data-pm-paper');
	paperChanged();
}
const isQuiet = (): boolean => document.documentElement.getAttribute('data-pm-paper') === 'quiet';
/** Set once there are pages. */
let paperChanged = (): void => {};

/** The open book: the printed leaf lies beside this one, and stays at the same height to the point. */
let beside = false;
let besideChanged = (): void => {};
function setBeside(on: boolean): void {
	if (on === beside) return;
	beside = on;
	besideChanged();
}

function setInsets(top: number, bottom: number): void {
	const style = document.documentElement.style, before = parseFloat(style.getPropertyValue('--pm-top')) || 0;
	const y = window.scrollY, t = Math.max(0, Math.round(top)), b = Math.max(0, Math.round(bottom));
	style.setProperty('--pm-top', `${t}px`);
	style.setProperty('--pm-bottom', `${b}px`);
	if (t !== before) window.scrollTo(0, scrollForInset(y, before, t, jumpedTo()));
}
/** Set once there are pages: whether the page in view was jumped to, and the reader has not moved since. */
let jumpedTo = (): boolean => false;

function post(message: Message): void {
	const handler = (window as unknown as { webkit?: { messageHandlers?: { pm?: { postMessage(m: unknown): void } } } }).webkit?.messageHandlers?.pm;
	if (handler) handler.postMessage(message);
	else console.log('pm', JSON.stringify(message));
}

/** Pages are drawn when within this many screen heights of the view. */
const NEAR = 1;
/** M5a: pages further than this many screens away let their pixels go (drawn again when near). */
const FAR = 1.75;
/** Gap between pages, CSS px. */
const GAP = 8;

export async function openDocument(url: string, root: HTMLElement): Promise<PDFDocumentProxy> {
	GlobalWorkerOptions.workerSrc = 'pdf.worker.min.mjs';
	document.documentElement.classList.add('pm-app');
	// CJK encodings and the 14 standard fonts come with the app (Web/cmaps, Web/standard_fonts).
	const pdf = await getDocument({ url, isEvalSupported: false, cMapUrl: 'cmaps/', cMapPacked: true, standardFontDataUrl: 'standard_fonts/' }).promise;
	// The app answers "opened" with the paper and the room under its bars, at once: what it calls must be there
	// already. The rest of the interface follows when the pages stand; an answer that came earlier used to be lost.
	// iOS polish: the pages without their printed margins (pageFit.ts), if the reader wants it.
	let fitted = new URLSearchParams(location.hash.slice(1)).get('fit') === '1';
	let refit = (): void => {};
	const setFit = (on: boolean): void => {
		if (on === fitted) return;
		fitted = on;
		refit();
	};
	const bridge: Record<string, unknown> = { setPaper, setInsets, setFit, setTextSize, setBeside };
	(window as unknown as { DuoLeafReader: unknown }).DuoLeafReader = bridge;
	post({ type: 'opened', pages: pdf.numPages });
	// M5a: the width follows the view (rotation, split view); pages are redrawn when it changes.
	let width = root.clientWidth || window.innerWidth;
	const ratio = Math.max(1, window.devicePixelRatio || 1);
	const slots: Slot[] = [];
	// M4c/M5a: the translated pages shown, by index — taps read them; a page drawn again is restored from them.
	const shownStates = new Map<number, PageTranslationState>();
	// Every page gets its place first (sized from page 1, corrected when drawn), so scrolling is stable.
	const first = await pdf.getPage(1);
	const base = first.getViewport({ scale: 1 });
	let paperExtent: Extent | undefined;
	const pageExtents = new Map<number, Extent>();
	if (fitted) paperExtent = await sampleExtent(pdf);
	/** The page's width on the screen, and its place: with the margins off it is wider than the view and shifted. */
	const fitOf = (page: number): PageFit => fitted ? fitForPage(paperExtent, pageExtents.get(page)) : WHOLE_PAGE;
	const pageWidth = (page: number): number => width * fitOf(page).scale;
	const place = (el: HTMLElement, page: number, height: number): void => {
		const fit = fitOf(page);
		el.style.width = fit.scale === 1 ? '' : `${width * fit.scale}px`;
		el.style.marginLeft = fit.start ? `${-width * fit.scale * fit.start}px` : '';
		el.style.height = `${height}px`;
	};
	for (let i = 1; i <= pdf.numPages; i++) {
		const el = document.createElement('div');
		el.className = 'pm-ios-page';
		el.setAttribute('data-page', String(i));
		place(el, i, Math.round((pageWidth(i) / base.width) * base.height));
		el.style.marginBottom = `${GAP}px`;
		root.appendChild(el);
		slots.push({ el, page: i, drawn: false, aspect: base.height / base.width, generation: 0 });
		el.style.position = 'relative';
	}
	/** The page in view, and the one last jumped to (it stays the page in view until the reader scrolls on). */
	let current = 0, pinned: { page: number; top: number } | undefined;
	/** M4d: the page slider — scrolls to a page (1-based). There before the first page is drawn: the app then goes back to the page last read. */
	jumpedTo = () => pinned !== undefined && !asText;
	bridge.goTo = (page: number, fraction = 0) => {
		if (asText) {
			article?.goTo(page, fraction);
			pinned = { page, top: window.scrollY };
			return update();
		}
		const el = slots[Math.min(Math.max(1, Math.round(page)), slots.length) - 1]?.el;
		if (!el) return;
		if (!(fraction > 0)) el.scrollIntoView({ block: 'start' });
		// Books-C: a heading, a little under the top of the view.
		else window.scrollTo(0, Math.max(0, el.offsetTop + Math.min(1, fraction) * el.offsetHeight - topInset() - 24));
		// iOS audit: the page asked for is the page in view, also where the paper ends before it can come to the top.
		pinned = { page: slots.findIndex(s => s.el === el) + 1, top: window.scrollY };
		update();
	};
	/** iOS audit: the printed leaf beside it was scrolled by the reader: the same place at the top here. */
	bridge.moveWithLeaf = (page: number, fraction: number) => {
		if (asText) {
			pinned = undefined;
			return article?.goTo(page, fraction);
		}
		const el = slots[Math.min(Math.max(1, Math.round(page)), slots.length) - 1]?.el;
		if (!el) return;
		pinned = undefined;
		// A little above the page is the gap over it (the fraction is negative there).
		const r = el.getBoundingClientRect();
		window.scrollTo(0, Math.max(0, window.scrollY + r.top + Math.min(1, Math.max(-GAP / r.height, fraction)) * r.height - topInset()));
	};
	const draw = (slot: Slot): Promise<void> => (slot.drawing ??= drawSlot(slot));
	// M5a: a canvas let go gives its pixels back at once (WebKit keeps them otherwise).
	const release = (canvas: HTMLCanvasElement): void => {
		canvas.width = 0;
		canvas.height = 0;
		canvas.remove();
	};
	/** M5a: a page far from view keeps its place (height) but not its pixels; its translation stays in memory. */
	const evict = (slot: Slot, force = false): void => {
		if (slot.placing && !force) return;
		slot.placing = undefined;
		for (const c of slot.el.querySelectorAll('canvas')) release(c);
		slot.el.querySelector('.pm-repage')?.remove();
		slot.canvas = undefined;
		slot.viewport = undefined;
		slot.drawn = false;
		slot.drawing = undefined;
		slot.generation++;
		// Half drawn: the rest is not drawn for nobody.
		slot.rendering?.cancel();
		slot.rendering = undefined;
		slot.evicted = true;
	};
	/** On the quiet paper a page's figures keep their own colours (quietPaper.ts). */
	let figures: Promise<PageFigures[]> | undefined;
	const shield = async (slot: Slot): Promise<void> => {
		if (!isQuiet()) return unshield(slot.el);
		const canvas = slot.canvas, boxes = await (figures ??= structured.then(s => figuresOf(s.sources)));
		if (!canvas || slot.canvas !== canvas || !slot.viewport || !isQuiet()) return;
		const viewport = slot.viewport;
		const shields = shieldFigures(
			canvas,
			boxes[slot.page - 1] ?? { boxes: [], text: [], prose: [], labels: [] },
			viewport.width,
			b => [...viewport.convertToViewportPoint(b[0], b[1]), ...viewport.convertToViewportPoint(b[2], b[3])] as PdfBox
		);
		// The printed leaf beside it keeps the same figures as they are.
		const px = (v: string): number => parseFloat(v) || 0;
		post({
			type: 'figures',
			page: slot.page,
			boxes: shields.filter(s => s.parentElement === slot.el).map((
				{ style: s }
			) => [...viewport.convertToPdfPoint(px(s.left), px(s.top) + px(s.height)), ...viewport.convertToPdfPoint(px(s.left) + px(s.width), px(s.top))])
		});
	};
	paperChanged = () => {
		for (const slot of slots) if (slot.canvas) void shield(slot).catch(() => {});
	};
	/** Pages translated in the reading view, not laid out on the printed page yet. */
	const unfitted = new Set<number>();
	/** Set once translation is ready. */
	let showSaved: (pageIndex: number) => Promise<PageTranslationState | undefined> = async () => undefined;
	const drawSlot = async (slot: Slot): Promise<void> => {
		slot.drawn = true;
		const generation = slot.generation;
		try {
			const page = await pdf.getPage(slot.page);
			// Let go before it was even read (a paper opens at the page left last, and the reader is off to another): no
			// pixels for it. It was given a canvas all the same, and drawn to the end.
			if (slot.generation !== generation) return;
			const viewport = page.getViewport({ scale: pageWidth(slot.page) / page.getViewport({ scale: 1 }).width });
			const canvas = document.createElement('canvas');
			canvas.width = Math.floor(viewport.width * ratio);
			canvas.height = Math.floor(viewport.height * ratio);
			canvas.style.width = `${viewport.width}px`;
			canvas.style.height = `${viewport.height}px`;
			slot.aspect = viewport.height / viewport.width;
			const before = slot.el.offsetHeight;
			place(slot.el, slot.page, viewport.height);
			// Another height than thought: what is below it moved, without a scroll event.
			if (beside && Math.abs(slot.el.offsetHeight - before) >= 1) update();
			slot.el.replaceChildren(canvas);
			slot.rendering = page.render({ canvasContext: canvas.getContext('2d')!, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
			await slot.rendering.promise;
			// M5a: dropped (scrolled far away, or the width changed) while drawing: let it go.
			if (slot.generation !== generation || !canvas.isConnected) {
				release(canvas);
				return;
			}
			slot.canvas = canvas;
			slot.viewport = viewport;
			void shield(slot).catch(() => {});
			post({ type: 'rendered', page: slot.page });
			// M5a: a page drawn again (its pixels were let go) shows its translation again, from memory (no request).
			// iOS audit: a page translated in an earlier session (or let go from memory) shows its translation from the
			// app's own store, without a request.
			const shown = slot.evicted ? shownStates.get(slot.page - 1) : undefined;
			slot.evicted = false;
			if (shown && !shown.evicted) {
				// Translated while it was read as text: fitted to the page now, with shorter texts where they are needed.
				if (!slot.placing) void overlay(shown, !unfitted.delete(slot.page - 1));
			}
			else void showSaved(slot.page - 1);
		} catch (e) {
			if (slot.generation !== generation) return;
			slot.drawn = false;
			slot.drawing = undefined;
			post({ type: 'error', message: `page ${slot.page}: ${String((e as Error)?.message ?? e)}` });
		}
	};
	let lastTop = { page: 0, fraction: -1 };
	/** Books-B: how far the app's top bar reaches over the page. */
	const topInset = (): number => parseFloat(document.documentElement.style.getPropertyValue('--pm-top')) || 0;
	/** The reading view, once asked for; `asText`: it is what is shown (from the start, if it was chosen before). */
	let article: ArticleView | undefined, asText = new URLSearchParams(location.hash.slice(1)).get('view') === 'text';
	document.documentElement.classList.toggle('pm-as-text', asText);
	const update = (): void => {
		if (asText) return updateText();
		const top = window.scrollY, bottom = top + window.innerHeight, margin = window.innerHeight * NEAR, far = window.innerHeight * FAR;
		for (const slot of slots) {
			const r = slot.el.offsetTop, h = slot.el.offsetHeight;
			if (r + h >= top - margin && r <= bottom + margin) void draw(slot);
			else if ((slot.drawn || slot.canvas) && (r + h < top - far || r > bottom + far)) evict(slot);
		}
		const under = top + topInset();
		// M5c: where the top of the view is (page and fraction), for the printed leaf beside it.
		const atTop = slots.find(s => s.el.offsetTop + s.el.offsetHeight > under);
		if (pinned && (touching || Math.abs(top - pinned.top) > 40)) pinned = undefined;
		const line = readingLine(
			{ top, height: window.innerHeight, under, maxTop: document.documentElement.scrollHeight - window.innerHeight },
			atTop?.el.offsetHeight ?? 0
		);
		const at = pinned?.page ?? pageAt(slots.map(s => ({ page: s.page, bottom: s.el.offsetTop + s.el.offsetHeight })), line, GAP);
		if (at !== current) post({ type: 'page', page: current = at });
		if (atTop && beside) {
			const r = atTop.el.getBoundingClientRect(), fraction = (topInset() - r.top) / Math.max(1, r.height);
			if (atTop.page !== lastTop.page || Math.abs(fraction - lastTop.fraction) * r.height >= 0.5) {
				lastTop = { page: atTop.page, fraction };
				post({ type: 'position', page: atTop.page, fraction });
			}
		}
		else if (atTop) {
			const fraction = Math.round(Math.min(1, Math.max(0, (under - atTop.el.offsetTop) / Math.max(1, atTop.el.offsetHeight))) * 100) / 100;
			if (atTop.page !== lastTop.page || Math.abs(fraction - lastTop.fraction) >= 0.02) {
				lastTop = { page: atTop.page, fraction };
				post({ type: 'position', page: atTop.page, fraction });
			}
		}
		bars(top);
	};
	besideChanged = () => {
		lastTop = { page: 0, fraction: -1 };
		update();
	};
	const bars = (top: number): void => {
		// M5b: reading down (40 pt or more) tucks the bars away; scrolling up, or the top, brings them back.
		// The bars going or coming change the view's height and shift the scroll position by their
		// height, while they animate: that shift is not the reader scrolling (else the bars would
		// flicker back at once), so for 0.9 s after a change the position is only followed.
		if (window.innerHeight !== chromeViewHeight || performance.now() - chromeToggled < 900) {
			chromeViewHeight = window.innerHeight;
			chromeFrom = top;
			return;
		}
		// The bounce past either end settles back by itself: measured from inside the scrollable range.
		const maxTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
		chromeFrom = Math.min(chromeFrom, maxTop);
		const dy = Math.min(top, maxTop) - chromeFrom;
		// Only a finger brings the bars back (dragging, or the glide after it): the view moving by
		// itself (insets settling, a jump to a page) is not the reader asking for them.
		const byFinger = touching || performance.now() - touchEnded < 1200;
		if (top < 10 || (dy < -12 && byFinger)) {
			chromeFrom = top;
			if (chromeHidden) {
				chromeToggled = performance.now();
				post({ type: 'chrome', hidden: chromeHidden = false, why: top < 10 ? 'top' : 'up', top: Math.round(top), dy: Math.round(dy) });
			}
		}
		else if (dy > 40) {
			chromeFrom = top;
			// Likewise only the reader's own reading down tucks them away (not a jump to a page, a new width).
			if (!chromeHidden && byFinger) {
				chromeToggled = performance.now();
				post({ type: 'chrome', hidden: chromeHidden = true, why: 'down', top: Math.round(top), dy: Math.round(dy) });
			}
		}
		// A jump (the contents, the slider) is followed too: reading on from there starts from there.
		else if (!byFinger || (chromeHidden && dy > 0)) chromeFrom = top;
	};
	/** The same for the reading view: the page and the place on it are those of the paragraph at the top. */
	const updateText = (): void => {
		if (!article) return;
		article.pictures();
		const at = pinned ?? { ...article.place(window.innerHeight * 0.25), top: 0 }, top = window.scrollY;
		if (pinned && (touching || Math.abs(top - pinned.top) > 40)) pinned = undefined;
		if (at.page !== current) post({ type: 'page', page: current = at.page });
		const place = article.place();
		if (place.page !== lastTop.page || Math.abs(place.fraction - lastTop.fraction) >= 0.02) {
			lastTop = place;
			post({ type: 'position', ...place });
		}
		bars(top);
	};
	/** Books-B: by a tap or by the app, not by scrolling. */
	const setChrome = (hidden: boolean, why: string): void => {
		if (hidden === chromeHidden) return;
		chromeHidden = hidden;
		chromeFrom = window.scrollY;
		chromeToggled = performance.now();
		post({ type: 'chrome', hidden, why, top: Math.round(window.scrollY) });
	};
	let chromeFrom = 0, chromeHidden = false, chromeToggled = 0, chromeViewHeight = window.innerHeight;
	// No touch yet: in the first second a jump (back to the page last read) was taken for a finger, and the bars went.
	let touching = false, touchEnded = -Infinity;
	window.addEventListener('touchstart', () => (touching = true), { passive: true });
	const touchUp = (): void => {
		touching = false;
		touchEnded = performance.now();
	};
	window.addEventListener('touchend', touchUp, { passive: true });
	window.addEventListener('touchcancel', touchUp, { passive: true });
	window.addEventListener('scroll', update, { passive: true });
	// M5a: a new width (rotation, split view): every page takes the new width — the one in
	// view stays where it was — and is drawn again when near, its translation laid over again
	// from memory.
	const relayout = (force = false): void => {
		const next = root.clientWidth || window.innerWidth;
		if (asText) return article?.resized();
		if (!force && Math.abs(next - width) < 2) return;
		const from = window.scrollY, under = from + topInset();
		const anchor = slots.find(s => s.el.offsetTop + s.el.offsetHeight > under);
		const past = anchor ? under - anchor.el.offsetTop : 0, height = anchor?.el.offsetHeight ?? 0;
		width = next;
		for (const slot of slots) {
			evict(slot, true);
			place(slot.el, slot.page, Math.round(pageWidth(slot.page) * slot.aspect));
		}
		if (anchor) {
			window.scrollTo(0, scrollAfterResize({ scrollY: from, past, height }, { top: anchor.el.offsetTop, height: anchor.el.offsetHeight }, topInset()));
		}
		post({ type: 'relayout', width: Math.round(width) });
		update();
	};
	let resizeTimer = 0;
	const relayoutSoon = (): void => {
		window.clearTimeout(resizeTimer);
		resizeTimer = window.setTimeout(() => relayout(), 150);
	};
	refit = (): void => {
		if (!fitted || paperExtent) return relayout(true);
		void sampleExtent(pdf).then(e => {
			paperExtent = e;
			relayout(true);
		});
	};
	if (typeof ResizeObserver !== 'undefined') new ResizeObserver(relayoutSoon).observe(root);
	window.addEventListener('resize', () => {
		update();
		relayoutSoon();
	});
	update();
	// 0.2: the translations known so far, by page and block: for the contents, the captions and the search. They stay
	// when a page is let go.
	const texts = new Map<number, ReadonlyMap<string, string>>();
	const known: {
		sections: ContentsItem[];
		words: WordCases;
		figures: FigureItem[];
		title: string[];
		outline: { title: string; id?: string; page: number }[];
	} = { sections: [], words: new Map(), figures: [], title: [], outline: [] };
	const textOf = (page: number, id: string): string | undefined => {
		const t = texts.get(page - 1)?.get(id);
		return t?.trim() ? oneLine(parseStyledSegments(t).map(s => s.text).join('')) : undefined;
	};
	const withText = <T extends { page: number; blockId: string }>(item: T): T & { translation?: string } => {
		const translation = textOf(item.page, item.blockId);
		return translation ? { ...item, translation } : item;
	};
	const sayContents = (): void => {
		post({ type: 'contents', items: known.sections.map(withText) });
		if (known.outline.length) {
			post({
				type: 'outline',
				items: known.outline.map(o => {
					const translation = o.id ? textOf(o.page, o.id) ?? textOf(o.page + 1, o.id) : undefined;
					return { title: readable(o.title, known.words), ...(translation ? { translation } : {}) };
				})
			});
		}
	};
	const sayTitle = (): void => {
		const parts = known.title.map(id => textOf(1, id));
		if (parts.length && parts.every(Boolean)) post({ type: 'titleText', text: parts.join(' ') });
	};
	const sayFigures = (): void => post({ type: 'figureIndex', items: known.figures.map(withText) });
	let sayTimer = 0;
	/** A page's translations came, from the service or from an earlier session. */
	const learn = (state: PageTranslationState): void => {
		if (state.evicted || !state.translations.size) return;
		texts.set(state.pageIndex, new Map(state.translations));
		window.clearTimeout(sayTimer);
		sayTimer = window.setTimeout(() => {
			sayContents();
			sayFigures();
			sayTitle();
			if (query) runSearch();
		}, 400);
	};
	const search = new PaperSearch();
	let query = '', readingSaved = false;
	let searchable: { id: string; fraction: number; source: string }[][] | undefined;
	const runSearch = (): void => {
		if (!searchable) return;
		const pages = searchable.map((blocks, i): SearchBlock[] => {
			const t = texts.get(i);
			return t ? blocks.map(b => ({ ...b, translation: textOf(i + 1, b.id) })) : blocks;
		});
		post({ type: 'found', query, ...search.run(query, pages), reading: readingSaved, translated: texts.size });
	};
	// M2b: the structure, after the first pages are drawn (it reads every page's text and drawing).
	const structured = new Promise<Structured>((resolve, reject) => {
		window.setTimeout(() => structure(pdf).then(resolve, reject), 300);
	});
	// The pages drawn before this was known.
	paperChanged();
	structured.catch(e => post({ type: 'error', message: `structure: ${String((e as Error)?.message ?? e)}` }));
	// M5b: the paper's title for the library: its metadata title when it is printed on page 1,
	// else the largest title there (once structured).
	const metadataTitle = String(((await pdf.getMetadata().catch(() => null))?.info as { Title?: string } | undefined)?.Title ?? '');
	const title = meaningfulTitle(metadataTitle);
	void structured.then(s => {
		// The pages whose text or pictures reach further out than the sampled ones get their own window.
		const before = slots.map(slot => fitOf(slot.page).scale);
		s.pages.forEach((p, i) => {
			const w = s.sizes[i]?.width ?? 0;
			const spans = [
				...p.blocks.flatMap(b => b.boundingBox ? [[b.boundingBox.x, b.boundingBox.x + b.boundingBox.width] as const] : []),
				...(s.images[i] ?? []).filter(r => r[2] - r[0] < w * 0.9).map(r => [r[0], r[2]] as const)
			];
			const e = extentOf(spans, w);
			if (e) pageExtents.set(i + 1, e);
		});
		if (fitted && slots.some((slot, i) => Math.abs(fitOf(slot.page).scale - before[i]!) > 0.005)) relayout(true);
		const found = paperTitle(metadataTitle, s.pages[0]?.blocks ?? []);
		if (found) post({ type: 'title', title: found });
		known.title = found ? titleBlocks(found, s.pages[0]?.blocks ?? []).map(b => b.id) : [];
		sayTitle();
		// Books-C: the sections, for a paper whose PDF has no outline.
		known.sections = contentsOf(s.pages.map(p => p.blocks), s.sizes);
		known.words = wordsOf(s.pages.map(p => p.blocks));
		sayContents();
		known.figures = figureIndex(s.sources, articleOf(s.sources));
		sayFigures();
	}).catch(e => post({ type: 'error', message: `contents: ${String((e as Error)?.message ?? e)}` }));
	// M3b: translation on request (the app's Translate button), laid over the page.
	// M3c: "translate while reading" (the plugin's autoPrefetch): the page in view, then the next ones.
	const auto = getPref<boolean>('autoPrefetch', true);
	const fromCache = new Set<number>();
	// iOS polish: several services at once, if chosen; the primary alone otherwise.
	const engines = await EnginePool.load(
		providerId(),
		parseEngines(getPref<string>('parallelProviders', '[]')),
		getPref<boolean>('parallelEnabled', false),
		async id => (await getApiKey(id)).length > 0
	);
	const docKey = pdf.fingerprints?.[0] ?? `pages-${pdf.numPages}`;
	post({ type: 'cache', dir: cacheFolder(docKey) });
	const demo = await DemoPaper.of(metadataTitle);
	const explain = async (text: string) => demo?.explain(text, explanationTarget()) ?? await explainPassage(text, title);
	const manager = createTranslation({
		docKey,
		builtIn: (blocks, target) => demo?.page(blocks, target) ?? null,
		prefetch: auto,
		pageCount: pdf.numPages,
		title,
		blocksFor: async pageIndex => (await structured).pages[pageIndex]?.blocks ?? [],
		shows: pageIndex => (asText ? Math.abs(pageIndex + 1 - current) <= 3 : slots[pageIndex]?.drawn === true),
		onWait: (pageIndex, code) => post({ type: 'waiting', page: pageIndex + 1, waiting: code }),
		onPage: state => {
			if (state.status === 'done' || state.fromCache) learn(state);
			if (state.fromCache) fromCache.add(state.pageIndex);
			if (article) {
				article.translated(state, state.status === 'done' || state.status === 'error');
				if (asText && state.status === 'done') sayText(state);
			}
			if (saving.has(state.pageIndex) && state.fromCache && (state.status === 'done' || state.status === 'idle')) {
				// What was kept, as it is: laid over; a page kept in part is translated further when asked.
				if (state.status === 'done') whole.note(state.pageIndex, state.status);
				const slot = slots[state.pageIndex];
				if (slot?.drawn) {
					if (state.status === 'done') {
						post({
							type: 'translation',
							page: state.pageIndex + 1,
							status: 'done',
							translated: state.translations.size,
							blocks: state.blocks.length
						});
					}
					void overlay(state, true);
				}
				else if (slot) {
					// Read for the export: laid over when it comes into view.
					shownStates.set(state.pageIndex, state);
					slot.evicted = true;
				}
				return;
			}
			post({
				type: 'translation',
				page: state.pageIndex + 1,
				status: state.status,
				translated: state.translations.size,
				blocks: state.blocks.length,
				...(state.error ? { error: state.error.code } : {})
			});
			if (state.status === 'done' && state.translations.size) {
				if (asText) {
					shownStates.set(state.pageIndex, state);
					unfitted.add(state.pageIndex);
					const slot = slots[state.pageIndex];
					if (slot) slot.evicted = true;
				}
				else void overlay(state);
			}
			whole.note(state.pageIndex, state.status);
		}
	}, engines);
	/** Pages being read back from the store. */
	const saving = new Map<number, Promise<PageTranslationState | undefined>>();
	showSaved = pageIndex => {
		const under = saving.get(pageIndex);
		if (under) return under;
		const job = structured.then(() => manager.showSaved(pageIndex)).catch(() => undefined).finally(() => saving.delete(pageIndex));
		saving.set(pageIndex, job);
		return job;
	};
	// The pages drawn while this was being set up.
	for (const slot of slots) if (slot.drawing) void slot.drawing.then(() => showSaved(slot.page - 1));
	// M5d: the whole paper, page by page (the app's Live Activity follows it).
	const whole = new WholePaper(
		pdf.numPages,
		pageIndex => structured.then(() => manager.ensurePage(pageIndex, 0, { foreground: false })),
		p => post({ type: 'whole', ...p }),
		undefined,
		engines.pagesAtOnce
	);
	let exportTest = !!new URLSearchParams(location.hash.slice(1)).get('exporttest');
	let resizeTest = new URLSearchParams(location.hash.slice(1)).get('resizetest') ? 1 : 0;
	let tapPage = Number(new URLSearchParams(location.hash.slice(1)).get('tapblock')) || 0;
	// M4c: a tap on a paragraph shows its original in place and in the app's sheet.
	const unpeek = listenForTaps(
		root,
		(pageIndex, id) => {
			const state = shownStates.get(pageIndex), block = ownerBlock(state?.blocks ?? [], id);
			if (!block) return undefined;
			// The figures and tables it speaks of, on other pages.
			const spoken = mentionsOf(block.sourceText), own = captionOf(block);
			const figures = known.figures.filter(f => spoken.includes(f.key) && f.page !== pageIndex + 1 && !(own && f.key === `${own.kind}-${own.number}`))
				.map(f => f.key);
			return { text: block.sourceText, type: block.type, translation: state?.translations.get(block.id), figures };
		},
		post,
		{
			// M5b: hold to see the original (with a light tap of feedback), double tap to zoom to the
			// column, two fingers held for every page's original; a tap moves the paragraph up first.
			doubleTapMs: 260,
			beside: () => beside,
			areas: (pageIndex, id, node) => {
				const lines = ownerBlock(shownStates.get(pageIndex)?.blocks ?? [], id)?.lineRectsPdf ?? [], slot = slots[pageIndex];
				if (!/::p\d+$/.test(id) || !slot?.viewport) return pdfAreas(lines);
				// One paragraph of a block: the lines printed where it lies.
				const page = slot.el.getBoundingClientRect(), r = node.getBoundingClientRect(), viewport = slot.viewport;
				const own = lines.filter(l => {
					const [x, y] = viewport.convertToViewportPoint((l[0] + l[2]) / 2, (l[1] + l[3]) / 2) as [number, number];
					return x > r.left - page.left - 2 && x < r.right - page.left + 2 && y > r.top - page.top - 2 && y < r.bottom - page.top + 2;
				});
				return pdfAreas(own.length ? own : lines);
			},
			onHold: () => post({ type: 'haptic' }),
			onDoubleTap: box => post({ type: 'zoom', ...box }),
			showOriginal: on => root.classList.toggle('pm-show-original', on),
			// A quick second tap is part of the same gesture.
			onEmptyTap: () => {
				if (performance.now() - chromeToggled > 350) setChrome(!chromeHidden, 'tap');
			},
			scrollIntoUpperHalf: async node => {
				// On iPad the card stands beside the paragraph: nothing moves.
				if (beside || window.innerWidth >= 640) return;
				const r = node.getBoundingClientRect();
				const delta = r.top + Math.min(r.height, window.innerHeight * 0.4) / 2 - window.innerHeight * 0.28;
				if (Math.abs(delta) < 24) return;
				window.scrollBy({ top: delta, behavior: 'smooth' });
				await new Promise(done => setTimeout(done, 320));
			}
		}
	);
	/** How a page stands in the reading view, told as the laid-out page tells it. */
	const sayText = (state: PageTranslationState): void => {
		const { placed, missing } = article!.tally(state.pageIndex + 1);
		post({
			type: 'overlay',
			page: state.pageIndex + 1,
			replaceable: placed,
			committed: placed,
			abandoned: 0,
			untranslated: missing,
			tableFailed: 0,
			ms: 0,
			compressRequests: 0,
			compressedBlocks: 0,
			cached: fromCache.has(state.pageIndex)
		});
	};
	/** A part of a page for the reading view, on a canvas of its own. */
	const pictureOf = async (n: number, box: PdfBox, cssWidth: number): Promise<HTMLCanvasElement> => {
		const page = await pdf.getPage(n), scale = Math.min(cssWidth * ratio / Math.max(1, box[2] - box[0]), 4 * ratio);
		const flat = page.getViewport({ scale }),
			a = flat.convertToViewportPoint(box[0], box[1]) as number[],
			b = flat.convertToViewportPoint(box[2], box[3]) as number[];
		const left = Math.min(a[0]!, b[0]!), top = Math.min(a[1]!, b[1]!), canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(Math.abs(b[0]! - a[0]!)));
		canvas.height = Math.max(1, Math.round(Math.abs(b[1]! - a[1]!)));
		await page.render({ canvasContext: canvas.getContext('2d')!, viewport: page.getViewport({ scale, offsetX: -left, offsetY: -top }) }).promise;
		return canvas;
	};
	const makeArticle = async (): Promise<ArticleView> => {
		const s = await structured;
		if (article) return article;
		const pages = articleOf(s.sources, continuityLinks(s.pages.map(p => p.blocks)));
		const size = (page: number) => ({
			width: s.sources[page - 1]!.width,
			height: s.sources[page - 1]!.height,
			bottom: s.sources[page - 1]!.origin?.[1] ?? 0
		});
		article = new ArticleView(document, entriesOf(pages, s.pages.map(p => p.blocks), size), {
			picture: pictureOf,
			size,
			explain: async (page, id) => {
				const block = s.pages[page - 1]?.blocks.find(b => b.id === id);
				if (!block) throw new Error('NO_BLOCK');
				return explain(block.sourceText);
			},
			// The page may have been let go from memory since.
			retranslate: (page, id) => showSaved(page - 1).then(() => manager.retranslateBlock(page - 1, id, { foreground: true })).catch(() => false),
			retryPage: page => start(page),
			showOnPage: (page, fraction) => {
				void setView('page', { page, fraction });
				post({ type: 'view', view: 'page' });
			},
			emptyTap: () => {
				if (performance.now() - chromeToggled > 350) setChrome(!chromeHidden, 'tap');
			}
		});
		root.after(article.el);
		// What is there already, from this session and from earlier ones.
		for (const state of shownStates.values()) if (!state.evicted) article.translated(state, true);
		void (async () => {
			for (let i = 0; i < pdf.numPages; i++) {
				if (shownStates.has(i) && !shownStates.get(i)!.evicted) continue;
				await showSaved(i);
			}
		})();
		return article;
	};
	/** From the printed pages to the text and back, at the same place. */
	const setView = async (view: 'text' | 'page', at?: { page: number; fraction: number }): Promise<void> => {
		if ((view === 'text') === asText && !at) return;
		const place = at ?? { ...lastTop, page: lastTop.page || current || 1, fraction: Math.max(0, lastTop.fraction) };
		unpeek();
		if (view === 'text') {
			try {
				await makeArticle();
			}
			catch {
				// The paper's text could not be read: the printed pages are always there.
				post({ type: 'view', view: 'page' });
				view = 'page';
			}
		}
		asText = view === 'text';
		document.documentElement.classList.toggle('pm-as-text', asText);
		if (asText) {
			for (const slot of slots) evict(slot, true);
			article!.resized();
		}
		else {
			// The page number stays while the pages take their places again.
			pinned = { page: place.page, top: window.scrollY };
			relayout(true);
		}
		(bridge.goTo as (page: number, fraction: number) => void)(place.page, place.fraction > 0.03 ? place.fraction : 0);
		if (asText) post({ type: 'rendered', page: place.page });
		// The pages translated so far, told anew: what counts as missing differs from view to view.
		if (asText) { for (const state of shownStates.values()) if (!state.evicted && state.status === 'done') sayText(state); }
	};
	bridge.setView = (view: string) => void setView(view === 'text' ? 'text' : 'page');
	/** Lays a translated page over its drawing. `restore`: shown before, so fitted with what is kept, without asking for shorter texts. */
	const overlay = async (state: PageTranslationState, restore = false): Promise<void> => {
		shownStates.set(state.pageIndex, state);
		const slot = slots[state.pageIndex];
		if (!slot || asText) return;
		await draw(slot);
		if (!slot.canvas || !slot.viewport || slot.placing) return;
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
		if (isQuiet()) void shield(slot).catch(() => {});
		// M3c: the plugin's order — widen, shrink, ask for a shorter text (two rounds), else keep the original.
		const element = built.element;
		slot.placing = element;
		const stats = await placePage(element, state.pageIndex, manager, engines.forPage(state.pageIndex), () => element.isConnected, {
			compress: restore ? 'stored' : true
		}).finally(() => {
			if (slot.placing === element) slot.placing = undefined;
		});
		if (!stats) return;
		post({
			type: 'overlay',
			page: state.pageIndex + 1,
			...stats,
			ms: Math.round(performance.now() - started),
			cached: fromCache.has(state.pageIndex),
			...(restore ? { restored: true } : {})
		});
		// CI (M5b): `exporttest=1` exports the translated PDF once page 1 is laid over.
		if (exportTest) {
			exportTest = false;
			void (window as unknown as { DuoLeafReader: { exportPdf(): Promise<void> } }).DuoLeafReader.exportPdf();
		}
		// CI (M5a): `resizetest=1` — the view narrows (as on rotation); the page and its translation must follow.
		if (resizeTest === 1) {
			resizeTest = 2;
			root.style.width = `${Math.round(width * 0.7)}px`; // the view's width; the pages follow
		}
		else if (resizeTest === 2 && restore) {
			resizeTest = 0;
			const canvasWidth = slot.canvas?.getBoundingClientRect().width ?? 0, overlayWidth = element.getBoundingClientRect().width;
			post({
				type: 'resizetest',
				width: Math.round(pageWidth(slot.page)),
				canvas: Math.round(canvasWidth),
				overlay: Math.round(overlayWidth),
				placed: stats.committed
			});
			root.style.width = '';
		}
		// CI (M4c): `tapblock=N` taps the middle of page N's first placed paragraph, as a finger would.
		if (tapPage === state.pageIndex + 1) {
			tapPage = 0;
			const paragraph = () => [...slots[state.pageIndex]!.el.querySelectorAll<HTMLElement>('[data-pm-block][data-pm-type="paragraph"]')].find(n => {
				if (n.hasAttribute('data-pm-unfit')) return false;
				const block = ownerBlock(state.blocks, n.getAttribute('data-pm-block') ?? '');
				return !new URLSearchParams(location.hash.slice(1)).get('tapfigure') || !!block && mentionsOf(block.sourceText).length > 0;
			});
			let node = paragraph();
			// The page may be laid out anew meanwhile (the open book takes its width): the paragraph that stays is tapped.
			for (let i = 0, last = ''; i < 20; i++) {
				node?.scrollIntoView({ block: 'center' });
				await new Promise(r => setTimeout(r, 300));
				const again = paragraph(), at = again ? JSON.stringify(again.getBoundingClientRect()) : '';
				const still = !!again && again === node && at === last;
				[node, last] = [again, at];
				if (still) break;
			}
			if (node) {
				const r = node.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
				document.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
				// CI (M5b): `explaintest=1` — the card's "Explain" on the paragraph tapped.
				if (new URLSearchParams(location.hash.slice(1)).get('explaintest')) {
					const id = node.getAttribute('data-pm-block') ?? '';
					setTimeout(
						() =>
							void (window as unknown as { DuoLeafReader: { explain(p: number, id: string): Promise<void> } }).DuoLeafReader.explain(
								state.pageIndex + 1,
								id
							),
						900
					);
				}
			}
		}
	};
	// M3c: translating while reading follows the page in view — once the reader
	// has asked for a translation in this paper (opening one costs nothing).
	let reading = false;
	const start = (page: number): void => {
		reading = auto;
		void structured.then(() => readPage(manager, page, { ahead: auto, whole: whole.running }));
	};
	if (auto) {
		let last = 0;
		window.addEventListener('scroll', () => {
			if (reading && current && current !== last) {
				last = current;
				void structured.then(() => readPage(manager, current, { ahead: true, whole: whole.running }));
			}
		}, { passive: true });
	}
	// CI: translate=<page> in the hash translates that page once its structure is known.
	// CI (M5d): `wholetest=1` translates the whole paper.
	if (new URLSearchParams(location.hash.slice(1)).get('wholetest')) void structured.then(() => whole.run(0));
	const asked = Number(new URLSearchParams(location.hash.slice(1)).get('translate'));
	if (asked > 0) start(asked);
	// CI (M5a): `scrolltest=1` scrolls from the first page to the last as a reader would and
	// reports the most canvases alive at once (pixels let go behind the reader).
	if (new URLSearchParams(location.hash.slice(1)).get('scrolltest')) {
		void (async () => {
			await new Promise(r => setTimeout(r, 800));
			// Scrolled as a finger would (the bars respond to a reader's scrolling only).
			touching = true;
			let most = 0, pixels = 0, peak: unknown;
			const step = window.innerHeight * 0.8;
			for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
				window.scrollTo(0, y);
				update();
				await new Promise(r => setTimeout(r, 120));
				const canvases = [...document.querySelectorAll('canvas')];
				if (canvases.length > most) {
					peak = {
						ms: Math.round(performance.now()),
						y: Math.round(y),
						top: Math.round(window.scrollY),
						at: canvases.map(c => {
							const el = c.parentElement!, slot = slots.find(o => o.el === el), r = el.getBoundingClientRect();
							return `${slot?.page ?? c.className}:${(r.top / window.innerHeight).toFixed(2)}+${Math.round(r.height)}x${c.width}${slot?.canvas === c ? '' : slot?.drawn ? 'D' : 'STRAY'}${slot?.placing ? 'P' : ''}`;
						})
					};
				}
				most = Math.max(most, canvases.length);
				pixels = Math.max(pixels, canvases.reduce((n, c) => n + c.width * c.height, 0));
			}
			// The step before may be reported once more (see below), and pages just drawn may move the end: until it stays.
			for (let held = 0, i = 0; held < 3 && i < 30; i++) {
				window.scrollTo(0, document.documentElement.scrollHeight);
				update();
				await new Promise(r => setTimeout(r, 200));
				held = current === slots.length ? held + 1 : 0;
			}
			await Promise.all(slots.map(s => s.drawing));
			const last = current;
			// The bars, at a reader's pace. On a slow machine WebKit reports the step before once more
			// after a scrollTo, which reads as a finger going up; steps 0.12 s apart cannot tell the two
			// apart. So: a jump back without a finger, then a few steps down with time to settle.
			touching = false;
			window.scrollTo(0, Math.max(0, window.scrollY - step * 4));
			await new Promise(r => setTimeout(r, 1500));
			touching = true;
			for (let i = 0; i < 3; i++) {
				window.scrollBy(0, step / 2);
				await new Promise(r => setTimeout(r, 1200));
			}
			touching = false;
			post({ type: 'scrolltest', pages: slots.length, maxCanvases: most, peak, maxMegapixels: Math.round(pixels / 1e5) / 10, last });
		})();
	}
	// CI (Books-B): `looktest=1` taps a margin twice: the bars go and come back, and the page does not move.
	if (new URLSearchParams(location.hash.slice(1)).get('looktest')) {
		void (async () => {
			const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
			await structured;
			window.scrollTo(0, 300);
			await wait(1200);
			const at = () => ({
				y: Math.round(slots[0]!.el.getBoundingClientRect().top * 10) / 10,
				width: window.innerWidth,
				height: window.innerHeight,
				scroll: window.scrollY
			});
			const tap = async () => {
				slots[0]!.el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 2, clientY: window.innerHeight / 2 }));
				await wait(1500);
			};
			const before = at();
			await tap();
			const hidden = chromeHidden, away = at();
			await tap();
			const back = at();
			post({
				type: 'looktest',
				hidden,
				shown: !chromeHidden,
				before,
				away,
				back,
				paper: document.documentElement.getAttribute('data-pm-paper') ?? 'original',
				top: topInset(),
				fit: Math.round(fitOf(1).scale * 100) / 100
			});
		})();
	}
	// CI: `texttest=1` reads page 1 as text once it is translated: a paragraph's original folds out, pictures are
	// drawn, and the way to the printed page and back ends at the same page.
	if (new URLSearchParams(location.hash.slice(1)).get('texttest')) {
		void (async () => {
			const wait = (ms: number) => new Promise(r => setTimeout(r, ms)), all = (q: string) => [...document.querySelectorAll<HTMLElement>(`#article ${q}`)];
			await structured;
			for (let i = 0; i < 60 && !all('.pm-a-text .pm-a-main:not(.pm-a-source)').length; i++) await wait(500);
			const main = all('.pm-a-text .pm-a-main:not(.pm-a-source)')[0];
			main?.click();
			await wait(600);
			const unfolded = all('.pm-a-other')[0]?.textContent?.length ?? 0;
			main?.click();
			(bridge.goTo as (page: number) => void)(2);
			await wait(1500);
			const from = current;
			await setView('page');
			await wait(1500);
			const printed = current, canvases = root.querySelectorAll('canvas').length;
			await setView('text');
			await wait(1500);
			post({
				type: 'texttest',
				blocks: all('.pm-a-block').length,
				translated: all('.pm-a-main:not(.pm-a-source)').length,
				pictures: all('.pm-a-picture').length,
				drawn: all('.pm-a-frame canvas').length,
				unfolded,
				size: main ? Math.round(parseFloat(getComputedStyle(main).fontSize)) : 0,
				wide: document.documentElement.scrollWidth - window.innerWidth,
				from,
				printed,
				canvases,
				back: current
			});
		})();
	}
	Object.assign(bridge, {
		/** Translates a page (1-based; default: the one in view). */
		translate: (page?: number) => start(page ?? (current || 1)),
		/**
		 * The paper was asked for before (the app remembers it): on from the page in view, the next ones ahead of the
		 * reader. Off: the page under way is finished, nothing more is asked for.
		 */
		follow: (on: boolean) => {
			reading = on && auto;
			// Once the page has come to where the reader was.
			if (reading) setTimeout(() => reading && start(current || 1), 400);
		},
		/** The paragraphs of a page that did not come, each asked for again. */
		retryMissing: async (page: number) => {
			const state = await showSaved(page - 1).then(s => s ?? shownStates.get(page - 1)), ids = state ? missingBlocks(state) : [];
			const results = await Promise.all(ids.map(id => manager.retranslateBlock(page - 1, id, { foreground: true }).catch(() => false)));
			post({ type: 'retried', page, asked: ids.length, came: results.filter(Boolean).length });
		},
		/** 0.2: the contents or the search are open: what was translated in earlier sessions is read in, page by page. */
		readSaved: async () => {
			if (readingSaved) return;
			readingSaved = true;
			await structured.catch(() => undefined);
			for (let i = 0; i < pdf.numPages; i++) if (!texts.has(i)) await showSaved(i);
			readingSaved = false;
			if (query) runSearch();
		},
		/** 0.2: the PDF's own outline, to be given back with its translations. */
		setOutline: async (entries: { title: string; page: number }[]) => {
			const pages = (await structured).pages.map(p => p.blocks), ids = outlineBlocks(entries, pages);
			known.outline = entries.map((e, i) => ({ ...e, id: ids[i] }));
			sayContents();
		},
		/** 0.2: finds words in the paper and its translation; the answer comes again as more of it is read in. */
		search: async (words: string) => {
			query = words;
			const s = await structured;
			if (!searchable) {
				const heads = runningHeads(s.pages.map(p => p.blocks), s.sizes.map(z => z.height));
				searchable = s.pages.map((p, i) =>
					p.blocks.filter(b => !heads[i]!.has(b.id) && b.sourceText.trim()).map(b => ({
						id: b.id,
						fraction: Math.min(1, Math.max(0, (b.boundingBox?.y ?? 0) / Math.max(1, s.sizes[i]!.height))),
						source: oneLine(b.sourceText)
					}))
				);
			}
			// Another word was asked for meanwhile: that one is answered.
			if (words === query) runSearch();
		},
		/** 0.2: a paragraph jumped to is marked for a moment. */
		flash: async (page: number, id: string) => {
			const block = (await structured).pages[page - 1]?.blocks.find(b => b.id === id), slot = slots[page - 1];
			if (!block || !slot) return;
			const areas = pdfAreas(block.lineRectsPdf ?? []);
			post({ type: 'flash', page, pdfRects: areas });
			if (asText) return article?.flash(page, id);
			await draw(slot);
			const viewport = slot.viewport;
			if (!viewport) return;
			for (const a of areas) {
				const [x0, y0, x1, y1] = [...viewport.convertToViewportPoint(a[0], a[1]), ...viewport.convertToViewportPoint(a[2], a[3])] as [
					number,
					number,
					number,
					number
				];
				const mark = document.createElement('div');
				mark.className = 'pm-flash';
				mark.style.cssText = `left:${Math.min(x0, x1) - 5}px;top:${Math.min(y0, y1) - 4}px;width:${Math.abs(x1 - x0) + 10}px;height:${
					Math.abs(y1 - y0) + 8
				}px`;
				slot.el.appendChild(mark);
				setTimeout(() => mark.remove(), 1600);
			}
		},
		/** M4c: the sheet closed — the tapped paragraph shows its translation again. */
		unpeek,
		/** M4d: the original switch — every page as the PDF draws it, or with its translation. */
		showOriginal: (on: boolean) => {
			unpeek();
			root.classList.toggle('pm-show-original', on);
			article?.showOriginal(on);
		},
		/** Books-B: the bars shown or put away by the app itself (its small capsule tapped). */
		setChromeHidden: (hidden: boolean) => setChrome(hidden, 'app'),
		/** Books-B: the paper's colour (original, cotton, warm, quiet). */
		setPaper,
		/** Books-B: the room under the app's bars, in points; the page in view stays where it is. */
		setInsets,
		/** M5b: the sheet's "Explain" — the plugin's deep explanation of the paragraph's original. */
		explain: async (page: number, id: string) => {
			const block = ownerBlock(shownStates.get(page - 1)?.blocks ?? (await structured).pages[page - 1]?.blocks ?? [], id);
			try {
				if (!block) throw new Error('NO_BLOCK');
				post({ type: 'explanation', id, sections: await explain(block.sourceText) });
			}
			catch (e) {
				post({ type: 'explanation', id, error: String((e as { code?: string })?.code ?? (e as Error)?.message ?? e) });
			}
		},
		/** M5b: the sheet's "Translate again" — this paragraph only, then laid over the page again. */
		retranslate: async (page: number, id: string) => {
			const ok = await manager.retranslateBlock(page - 1, id.replace(/::p\d+$/, ''), { foreground: true }).catch(() => false);
			post({ type: 'retranslated', id, ok });
		},
		/** M5d: translate the whole paper, from the page in view; `stopWhole` ends it after the page under way. */
		translateWhole: () => void whole.run(Math.max(0, (current || 1) - 1)),
		stopWhole: () => whole.stop(),
		/** M5b: the translated PDF (the plugin's exporter): every translated page, written to the app's temporary folder. */
		exportPdf: async (name = 'paper', folder = '') => {
			try {
				// iOS audit: every page there is a translation of, also from earlier sessions.
				await structured;
				const states: PageTranslationState[] = [];
				for (let i = 0; i < pdf.numPages; i++) {
					const live = shownStates.get(i);
					const state = live && !live.evicted ? live : await showSaved(i) ?? shownStates.get(i);
					// Its content as it is now: the store may let the page go again while the later ones are read.
					if (state?.translations.size) states.push({ ...state });
				}
				const source = new Uint8Array(await (await fetch(url)).arrayBuffer());
				const out = await exportTranslatedPdf(source, states);
				const dir = folder ? platform().paths.join(platform().paths.tempDir, folder) : platform().paths.tempDir;
				const path = platform().paths.join(dir, `${name.replace(/[/\\:]/g, '-')}.pdf`);
				await platform().files.write(path, out.bytes, { mode: 'overwrite' });
				post({ type: 'exported', path, pages: out.pages, total: pdf.numPages, kept: out.kept });
			}
			catch (e) {
				post({ type: 'exported', error: String((e as Error)?.message ?? e) });
			}
		}
	});

	if (asText) void setView('text', { page: 1, fraction: 0 });
	return pdf;
}

interface Slot {
	el: HTMLElement;
	page: number;
	drawn: boolean;
	/** M5a: height / width of the page (page 1's until drawn). */
	aspect: number;
	/** M5a: bumped when the slot lets its pixels go; a drawing of an older generation is dropped. */
	generation: number;
	/** M5a: its pixels were let go; drawn again, its translation is laid over again from memory. */
	evicted?: boolean;
	/** M5a: the translation being fitted (the page keeps its pixels meanwhile, unless the width changes). */
	placing?: HTMLElement;
	/** Being drawn, or drawn. */
	rendering?: { cancel(): void; promise: Promise<unknown> };
	drawing?: Promise<void>;
	canvas?: HTMLCanvasElement;
	viewport?: {
		width: number;
		height: number;
		scale: number;
		convertToViewportPoint(x: number, y: number): number[];
		convertToPdfPoint(x: number, y: number): number[];
	};
}
interface Structured {
	pages: PageStructure[];
	images: PdfRect[][];
	/** What the reading view is made from. */
	sources: PageSource[];
	sizes: { width: number; height: number }[];
}

/** Where the text stands on up to six pages spread over the paper (pageFit.ts); quick, so the first drawing has it. */
async function sampleExtent(pdf: PDFDocumentProxy): Promise<Extent | undefined> {
	const n = pdf.numPages, count = Math.min(6, n);
	let out: Extent | undefined;
	for (let k = 0; k < count; k++) {
		try {
			const page = await pdf.getPage(1 + Math.round((k * (n - 1)) / Math.max(1, count - 1)));
			const [x0 = 0, , x1 = 0] = page.view, spans: [number, number][] = [];
			// A page shown turned has its text measured the other way: the whole page is shown.
			if (page.rotate % 180) return undefined;
			for (const item of (await page.getTextContent()).items) {
				if (!('str' in item) || !item.str.trim()) continue;
				const [a, b, , , e] = item.transform as number[];
				if (Math.abs(b ?? 0) > Math.abs(a ?? 0) * 0.2) continue; // set along the edge
				spans.push([(e ?? 0) - x0, (e ?? 0) - x0 + item.width]);
			}
			out = union(out, extentOf(spans, x1 - x0));
		}
		catch {
			// a page that cannot be read says nothing about the margins
		}
	}
	return out;
}

/** Blocks per page and per type, as the plugin's pipeline finds them; the pages' structures for translation. */
export async function structure(pdf: PDFDocumentProxy): Promise<Structured> {
	const started = performance.now();
	const doc = pdf as unknown as PdfjsDocument, ops = OPS as unknown as Record<string, number>;
	// M5a: each page's text and drawing read once (not three times), its PDF.js data released after.
	const spans = await readDocumentOnce('doc', doc, ops);
	const read = Math.round(performance.now() - started);
	// M5a: the refiners the plugin runs by default (TextExtractor), the same preference
	// overriding them — so the app finds the plugin's blocks, and its cache keys.
	const options = structureOptions();
	const blocks: number[] = [], types: Record<string, number> = {}, pages: PageStructure[] = [], sources: PageSource[] = [];
	structureDocumentSpans(spans, (runs, pageIndex, result) => {
		pages[pageIndex] = result;
		const page = spans.pages[pageIndex]!;
		sources[pageIndex] = {
			blocks: result.blocks,
			drops: result.drops,
			runs,
			images: (spans.images?.[pageIndex] ?? []) as PdfBox[],
			edges: (spans.edges?.[pageIndex] ?? []) as PdfBox[],
			width: page.pageWidth,
			height: page.pageHeight,
			origin: page.origin
		};
		blocks[pageIndex] = result.blocks.length;
		for (const b of result.blocks) types[b.type] = (types[b.type] ?? 0) + 1;
	}, options);
	post({ type: 'structure', blocks, types, refine: options.enabled.join(','), ms: Math.round(performance.now() - started), readMs: read });
	return { pages, sources, images: spans.images ?? [], sizes: spans.pages.map(p => ({ width: p.pageWidth, height: p.pageHeight })) };
}

function start(): void {
	// M3a: the app's platform (prefs, Keychain, URLSession, files), before any core code runs.
	const boot = (window as unknown as { __pmBoot?: Boot }).__pmBoot;
	if (boot) setPlatform(iosPlatform(boot));
	// M4b: the page's own strings in the app's language (a browser: its own).
	applyAppLocale(boot?.locale ?? navigator.language);
	// M5b: the settings' "Test connection": the plugin's own test, then nothing else.
	const probe = (window as unknown as { __pmProbe?: Probe }).__pmProbe;
	if (boot && probe) {
		void runProbe(probe).then(result => post({ type: 'probe', ...result }));
		return;
	}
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
	setPaper(params.get('paper') ?? '');
	if (Number(params.get('size')) > 0) setTextSize(Number(params.get('size')));
	setInsets(Number(params.get('top')) || 0, Number(params.get('bottom')) || 0);
	openDocument(doc, root).catch(e => post({ type: 'error', message: String((e as Error)?.message ?? e) }));
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
