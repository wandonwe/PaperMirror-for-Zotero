/**
 * TRACE 6.0 (iOS M2b): one PDF, read with PDF.js and structured page by page
 * with the plugin's pipeline. Shared by the corpus tools (scripts/corpus/
 * docPipeline.ts, which adds its file caches) and the iOS reader, so the app
 * finds the blocks the corpus measures, by construction. Moved here from
 * docPipeline.ts unchanged; it takes an opened PDF.js document instead of a
 * file, so it needs no file system and runs in WebKit.
 */
import { structureSpanPage, type PageStructure, type SpanPage } from './pagePipeline';
import { textContentItemRect } from './textContentRect';
import { isBoldFontName } from './paragraphHeuristics';
import { buildSampledDocumentStyle, documentStyleSample, referencesContinueOnto, type DocumentStyle } from './documentStyle';
import { borderGrid, borderGrids, segmentsFromOperatorList, type BorderGrid, type Segment } from './tableBorders';
import { normalizeItems } from './pageOrigin';
import { imagePaintsFromOperatorList, imageRectsFromOperatorList, isFaintPageBackground, type PdfRect } from './imageObstacles';
import type { RefineMode } from './refine/types';
import type { RefinerSet } from './refine/registry';

export interface DocSpans {
	doc: string;
	pages: SpanPage[];
	edges?: Segment[][];
	images?: PdfRect[][];
	weights?: 1;
	origins?: 1;
	views?: 1;
}

/** The parts of a PDF.js page this module uses. */
export interface PdfjsPage {
	view?: number[];
	getViewport(options: { scale: number }): { width: number; height: number };
	getTextContent(): Promise<{ items: unknown[] }>;
	getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
	commonObjs: { get(id: string, callback?: (v: unknown) => void): unknown };
	objs: { get(id: string, callback?: (v: unknown) => void): unknown };
}
export interface PdfjsDocument {
	numPages: number;
	getPage(n: number): Promise<PdfjsPage>;
}

/** One page's text runs, as the plugin's adapter reads them (5.1 bold, 5.2 origin, B2 unturned size). */
export async function readPageSpans(page: PdfjsPage): Promise<SpanPage> {
	const content = await page.getTextContent();
	// 5.1: bold runs, from the embedded font names — the plugin's adapter does the same.
	await page.getOperatorList();
	return spansFromContent(page, content);
}

/** The runs of a page whose fonts are loaded (its operator list was read). */
function spansFromContent(page: PdfjsPage, content: { items: unknown[] }): SpanPage {
	const vp = page.getViewport({ scale: 1 });
	const bold = new Set<string>();
	for (const id of new Set((content.items as Array<{ fontName?: string }>).map(i => i.fontName).filter(Boolean) as string[])) {
		try {
			const f = page.commonObjs.get(id) as { name?: string };
			if (f?.name && isBoldFontName(f.name)) bold.add(id);
		}
		catch { /* not bound */ }
	}
	const items = [];
	for (const raw of content.items as Array<{ str?: string; transform?: number[]; width?: number; fontName?: string }>) {
		if (!raw.str?.trim() || !Array.isArray(raw.transform) || typeof raw.width !== 'number') continue;
		const r = textContentItemRect(raw.transform, raw.width);
		if (r) items.push({ text: raw.str, rect: r.rect, fontSize: r.fontSize, ...(raw.fontName && bold.has(raw.fontName) ? { bold: true } : {}) });
	}
	// 5.2: crop box origin, as the plugin's adapter reports it (view[0], view[1]).
	const [ox, oy] = (page.view ?? [0, 0]) as number[];
	// TRACE B2: the page's own size, unturned — runs are in unturned user space, and
	// the plugin's adapter takes the size from the view box too (a /Rotate 90 page
	// used to come out 783 × 594 with runs up to y = 696).
	const [vx0, vy0, vx1, vy1] = (page.view ?? [0, 0, vp.width, vp.height]) as number[];
	return { items, pageWidth: vx1! - vx0!, pageHeight: vy1! - vy0!, ...(ox || oy ? { origin: [ox!, oy!] as [number, number] } : {}) };
}

export async function readDocumentSpans(doc: string, pdfDoc: PdfjsDocument): Promise<DocSpans> {
	const pages: SpanPage[] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) pages.push(await readPageSpans(await pdfDoc.getPage(n)));
	return { doc, pages, weights: 1, origins: 1, views: 1 };
}

/** Each page's drawn segments (the plugin's getPageEdgesPdf parse). */
export async function readDocumentEdges(pdfDoc: PdfjsDocument, OPS: Record<string, number>): Promise<Segment[][]> {
	const out: Segment[][] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const ops = await (await pdfDoc.getPage(n)).getOperatorList();
		out.push(segmentsFromOperatorList(ops.fnArray, ops.argsArray, OPS, 20000));
	}
	return out;
}

/**
 * TRACE B1: each page's image rectangles — the obstacles the plugin takes from
 * getImageRectsPdf (same operator-list parse). As in the plugin, an image
 * painted before any text, repeated in the document and faint
 * (isFaintPageBackground on its pixels) is a page background, not an obstacle.
 * "Repeated" is told here by the same rectangle on three or more pages (the
 * plugin compares the image's object reference).
 */
export async function readDocumentImages(pdfDoc: PdfjsDocument, ops: Record<string, number>): Promise<PdfRect[][]> {
	const pages: { page: PdfjsPage; fn: number[]; args: unknown[]; rects: PdfRect[] }[] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const page = await pdfDoc.getPage(n);
		const list = await page.getOperatorList();
		pages.push({ page, fn: list.fnArray, args: list.argsArray, rects: imageRectsFromOperatorList(list.fnArray, list.argsArray, ops) });
	}
	const key = (r: PdfRect) => r.map(v => Math.round(v)).join(',');
	const seen = new Map<string, number>();
	for (const p of pages) for (const k of new Set(p.rects.map(key))) seen.set(k, (seen.get(k) ?? 0) + 1);
	const out: PdfRect[][] = [];
	for (const p of pages) {
		const ignored = new Set<number>();
		for (let i = 0; i < p.fn.length; i++) {
			if (p.fn[i] === ops.beginText) break;
			if (p.fn[i] !== ops.paintImageXObject) continue;
			const rect = imageRectsFromOperatorList(p.fn.slice(0, i + 1), p.args, ops).at(-1);
			if (!rect || (seen.get(key(rect)) ?? 0) < 3) continue;
			const id = (p.args[i] as unknown[] | undefined)?.[0];
			if (typeof id !== 'string') continue;
			const objs = id.startsWith('g_') ? p.page.commonObjs : p.page.objs;
			const image = await new Promise<{ data?: Uint8ClampedArray; kind?: number } | undefined>(resolve => {
				const timer = setTimeout(() => resolve(undefined), 2000);
				try {
					objs.get(id, (v: unknown) => {
						clearTimeout(timer);
						resolve(v as { data?: Uint8ClampedArray; kind?: number });
					});
				}
				catch {
					clearTimeout(timer);
					resolve(undefined);
				}
			});
			if (image?.data && (image.kind === 2 || image.kind === 3) && isFaintPageBackground(image.data, image.kind === 2 ? 3 : 4, rect, true, true)) {
				ignored.add(i);
			}
		}
		out.push(imageRectsFromOperatorList(p.fn, p.args, ops, 12, ignored));
	}
	return out;
}

/** A paint before any text that may be a page background (TRACE B1), checked once. */
interface BackgroundCandidate {
	key: string;
	index: number;
	faint: boolean;
}
/** What one pass over a page keeps: small results, not the operator list. */
interface PageOnce {
	spans: SpanPage;
	edges: Segment[];
	paints: { index: number; rect: PdfRect }[];
	candidates: BackgroundCandidate[];
}

const rectKey = (r: PdfRect) => r.map(v => Math.round(v)).join(',');

/**
 * One page read once (TRACE 6.0 iOS M5a): its text and its operator list, a
 * single time each, for the runs (with bold), the drawn segments and the image
 * rectangles. readDocumentSpans + readDocumentEdges + readDocumentImages give
 * the same results from three passes (tests/unit/pdfDocumentOnce60.test.ts
 * compares them page by page on real papers).
 */
async function readPageOnce(page: PdfjsPage, ops: Record<string, number>): Promise<PageOnce> {
	const content = await page.getTextContent();
	const list = await page.getOperatorList();
	const spans = spansFromContent(page, content);
	const fn = list.fnArray, args = list.argsArray;
	const edges = segmentsFromOperatorList(fn, args, ops as never, 20000);
	const paints = imagePaintsFromOperatorList(fn, args, ops);
	const candidates: BackgroundCandidate[] = [];
	for (let i = 0; i < fn.length; i++) {
		if (fn[i] === ops.beginText) break;
		if (fn[i] !== ops.paintImageXObject) continue;
		// As readDocumentImages: the last kept rectangle painted up to here.
		const rect = paints.filter(p => p.index <= i).at(-1)?.rect;
		if (!rect) continue;
		const id = (args[i] as unknown[] | undefined)?.[0];
		if (typeof id !== 'string') continue;
		const objs = id.startsWith('g_') ? page.commonObjs : page.objs;
		const image = await new Promise<{ data?: Uint8ClampedArray; kind?: number } | undefined>(resolve => {
			const timer = setTimeout(() => resolve(undefined), 2000);
			try {
				objs.get(id, (v: unknown) => {
					clearTimeout(timer);
					resolve(v as { data?: Uint8ClampedArray; kind?: number });
				});
			}
			catch {
				clearTimeout(timer);
				resolve(undefined);
			}
		});
		const faint =
			!!(image?.data && (image.kind === 2 || image.kind === 3) && isFaintPageBackground(image.data, image.kind === 2 ? 3 : 4, rect, true, true));
		candidates.push({ key: rectKey(rect), index: i, faint });
	}
	return { spans, edges, paints, candidates };
}

/**
 * The whole document in one pass (M5a): each page's text and operator list read
 * once, the page's PDF.js resources released after it (`cleanup`), so only the
 * runs, segments and rectangles stay in memory. Same DocSpans as the three
 * readers above.
 */
export async function readDocumentOnce(
	doc: string,
	pdfDoc: PdfjsDocument,
	ops: Record<string, number>,
	onPage?: (pageIndex: number) => void
): Promise<DocSpans> {
	const pages: PageOnce[] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const page = await pdfDoc.getPage(n);
		pages.push(await readPageOnce(page, ops));
		(page as PdfjsPage & { cleanup?: () => unknown }).cleanup?.();
		onPage?.(n - 1);
	}
	// "Repeated": the same rectangle on three or more pages (readDocumentImages).
	const seen = new Map<string, number>();
	for (const p of pages) for (const k of new Set(p.paints.map(x => rectKey(x.rect)))) seen.set(k, (seen.get(k) ?? 0) + 1);
	const images = pages.map(p => {
		const ignored = new Set(p.candidates.filter(c => c.faint && (seen.get(c.key) ?? 0) >= 3).map(c => c.index));
		return p.paints.filter(x => !ignored.has(x.index)).map(x => x.rect);
	});
	return { doc, pages: pages.map(p => p.spans), edges: pages.map(p => p.edges), images, weights: 1, origins: 1, views: 1 };
}

/**
 * 跨页上下文 —— 与插件 TextExtractor 的取法一致(改插件时同步改这里)。
 *   legacy: 5.0 重构前 —— 参考文献靠"前面已抽过的页"累积(这里按顺序翻页,
 *           是旧取法的最好情况),正文字号未知。
 *   style:  全篇样式(documentStyle)给出,与翻页顺序无关。
 */
export type ContextMode = 'style' | 'legacy';
export function documentPageContext(pageIndex: number, style: DocumentStyle, startedSoFar: boolean, mode: ContextMode = 'style', includeReferences = true) {
	if (mode === 'legacy') {
		// 正文字号:插件的 prime() 取当前页中位字号,与全篇统计相近 —— 用同一个值,
		// 让对比只反映参考文献范围的变化。
		return { pageIndex, includeReferences, referencesAlreadyStarted: startedSoFar, bodyFontSize: style.bodyFontSize };
	}
	return {
		pageIndex,
		includeReferences,
		referencesAlreadyStarted: referencesContinueOnto(style, pageIndex),
		bodyFontSize: style.bodyFontSize,
		knownGutters: style.columnGutters,
		referencesStartHere: style.referenceRanges.some(([a]) => a === pageIndex),
		paragraphIndent: style.paragraphIndent,
		furniture: style.furniture
	};
}

/**
 * Every page of one document through the plugin's pipeline, in page order, with
 * the document style and border grids the plugin would use. `observe` sees each
 * page's input runs (as extracted) next to its result.
 */
export type Extracted = { text: string; rect: [number, number, number, number] }[];
export interface StructureOptions {
	refine?: RefineMode;
	refiners?: RefinerSet;
	context?: ContextMode;
	/** 5.2: reproduce the pre-5.2 handling of a crop box origin (for comparison). */
	noOrigin?: boolean;
	/** iOS M5b: the plugin's translateReferences preference (TextExtractor includeReferences); default true, as the corpus tools read. */
	includeReferences?: boolean;
}
export function structureDocumentSpans(
	spans: DocSpans,
	observe: (extracted: Extracted, pageIndex: number, result: PageStructure) => void,
	options: StructureOptions = {}
): void {
	const noOrigin = !!options.noOrigin;
	// 5.1: the plugin samples long documents; so does the corpus tool.
	const sample = documentStyleSample(spans.pages.length);
	const style = buildSampledDocumentStyle(
		sample,
		sample.map(i => spans.pages[i]!).map(p => (noOrigin ? p : { ...p, items: normalizeItems(p.items, p.origin) })),
		spans.pages.length
	);
	let started = false;
	spans.pages.forEach((page, pageIndex) => {
		const segs = spans.edges?.[pageIndex];
		const grids: { grid?: BorderGrid | null; grids?: BorderGrid[] } = segs?.length
			? { grid: borderGrid(segs, { pageHeight: page.pageHeight }), grids: borderGrids(segs, { pageHeight: page.pageHeight }) }
			: {};
		// Copied first: callers must see the runs as extracted, whatever the pipeline does to its input.
		const extracted = page.items.map(i => ({ text: i.text, rect: [...i.rect] as [number, number, number, number] }));
		const images = spans.images?.[pageIndex];
		// TRACE 6.0 (C2): the plugin hands every painted segment to the legend pass
		// (textExtractor: legendSegmentsPdf); the tools did not, so chart legends
		// were scored as the plugin never builds them.
		const legends = segs ? { legendSegmentsPdf: segs } : {};
		const result = structureSpanPage(noOrigin ? { ...page, origin: undefined } : page, {
			...documentPageContext(pageIndex, style, started, options.context, options.includeReferences ?? true),
			...grids,
			...legends,
			...(images?.length ? { obstacles: images } : {}),
			...(options.refine ? { refine: options.refine, refiners: options.refiners } : {})
		});
		started ||= result.referencesStarted;
		observe(extracted, pageIndex, result);
	});
}
