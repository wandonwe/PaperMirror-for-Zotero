/**
 * The corpus tool's extraction and per-document pipeline, shared with the
 * evaluation command (scripts/eval) so both run exactly the same code.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { structureSpanPage, type PageStructure, type SpanPage } from '../../src/reader/pagePipeline';
import { textContentItemRect } from '../../src/reader/zoteroReaderAdapter';
import { isBoldFontName } from '../../src/reader/paragraphHeuristics';
import { buildSampledDocumentStyle, documentStyleSample, referencesContinueOnto, type DocumentStyle } from '../../src/reader/documentStyle';
import { borderGrid, borderGrids, segmentsFromOperatorList, type BorderGrid, type Segment } from '../../src/reader/tableBorders';
import { normalizeItems } from '../../src/reader/pageOrigin';
import { imageRectsFromOperatorList, isFaintPageBackground, type PdfRect } from '../../src/reader/imageObstacles';
import type { RefineMode } from '../../src/reader/refine/types';
import type { RefinerSet } from '../../src/reader/refine/registry';

export interface DocSpans { doc: string; pages: SpanPage[]; edges?: Segment[][]; images?: PdfRect[][]; weights?: 1; origins?: 1; views?: 1 }

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}

export async function readSpans(pdf: string, cacheDir: string): Promise<DocSpans> {
	const doc = basename(pdf).replace(/\.pdf$/i, '');
	const cache = join(cacheDir, `${doc}.json`);
	if (existsSync(cache)) {
		const cached = JSON.parse(readFileSync(cache, 'utf8')) as DocSpans;
		// 5.1: caches written before font weights were recorded are re-read.
		// TRACE B2: and those that took a turned page's size from the turned viewport.
		if (cached.weights && cached.origins && cached.views) return cached;
	}
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const pdfDoc = await getDocument({ data: new Uint8Array(readFileSync(pdf)), useSystemFonts: true, verbosity: 0 }).promise;
	const pages: SpanPage[] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const page = await pdfDoc.getPage(n);
		const vp = page.getViewport({ scale: 1 });
		const content = await page.getTextContent();
		// 5.1: bold runs, from the embedded font names — the plugin's adapter does the same.
		await page.getOperatorList();
		const bold = new Set<string>();
		for (const id of new Set((content.items as Array<{ fontName?: string }>).map(i => i.fontName).filter(Boolean) as string[])) {
			try { const f = page.commonObjs.get(id) as { name?: string }; if (f?.name && isBoldFontName(f.name)) bold.add(id); } catch { /* not bound */ }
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
		pages.push({ items, pageWidth: vx1! - vx0!, pageHeight: vy1! - vy0!, ...(ox || oy ? { origin: [ox!, oy!] as [number, number] } : {}) });
	}
	const out: DocSpans = { doc, pages, weights: 1, origins: 1, views: 1 };
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

/** 每页的绘图线段(与插件 getPageEdgesPdf 同一套解析),缓存在 <out>/edges/。 */
export async function readEdges(pdf: string, cacheDir: string): Promise<Segment[][]> {
	const doc = basename(pdf).replace(/\.pdf$/i, '');
	const cache = join(cacheDir, `${doc}.json`);
	if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8')) as Segment[][];
	const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const pdfDoc = await getDocument({ data: new Uint8Array(readFileSync(pdf)), useSystemFonts: true, verbosity: 0 }).promise;
	const out: Segment[][] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const page = await pdfDoc.getPage(n);
		const ops = await page.getOperatorList();
		out.push(segmentsFromOperatorList(ops.fnArray, ops.argsArray, OPS as unknown as Record<string, number>, 20000));
	}
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

/**
 * TRACE B1: each page's image rectangles — the obstacles the plugin takes from
 * getImageRectsPdf (same operator-list parse), cached in <out>/images/. As in
 * the plugin, an image painted before any text, repeated in the document and
 * faint (isFaintPageBackground on its pixels) is a page background, not an
 * obstacle. "Repeated" is told here by the same rectangle on three or more
 * pages (the plugin compares the image's object reference).
 */
export async function readImages(pdf: string, cacheDir: string): Promise<PdfRect[][]> {
	const doc = basename(pdf).replace(/\.pdf$/i, '');
	const cache = join(cacheDir, `${doc}.json`);
	if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8')) as PdfRect[][];
	const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const ops = OPS as unknown as Record<string, number>;
	const pdfDoc = await getDocument({ data: new Uint8Array(readFileSync(pdf)), useSystemFonts: true, verbosity: 0 }).promise;
	const pages: { page: any; fn: number[]; args: unknown[]; rects: PdfRect[] }[] = [];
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
			const image = await new Promise<any>(resolve => {
				const timer = setTimeout(() => resolve(undefined), 2000);
				try {
					objs.get(id, (v: unknown) => {
						clearTimeout(timer);
						resolve(v);
					});
				}
				catch {
					clearTimeout(timer);
					resolve(undefined);
				}
			});
			if (image?.data && (image.kind === 2 || image.kind === 3) && isFaintPageBackground(image.data, image.kind === 2 ? 3 : 4, rect, true, true)) ignored.add(i);
		}
		out.push(imageRectsFromOperatorList(p.fn, p.args, ops, 12, ignored));
	}
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

/**
 * 跨页上下文 —— 与插件 TextExtractor 的取法一致(改插件时同步改这里)。
 *   legacy: 5.0 重构前 —— 参考文献靠"前面已抽过的页"累积(这里按顺序翻页,
 *           是旧取法的最好情况),正文字号未知。
 *   style:  全篇样式(documentStyle)给出,与翻页顺序无关。
 */
const CONTEXT = arg('context') ?? 'style';
/** 5.2: --no-origin reproduces the pre-5.2 handling of a crop box origin (for comparison). */
const NO_ORIGIN = process.argv.includes('--no-origin');
function contextFor(pageIndex: number, style: DocumentStyle, startedSoFar: boolean) {
	if (CONTEXT === 'legacy') {
		// 正文字号:插件的 prime() 取当前页中位字号,与全篇统计相近 —— 用同一个值,
		// 让对比只反映参考文献范围的变化。
		return { pageIndex, includeReferences: true, referencesAlreadyStarted: startedSoFar, bodyFontSize: style.bodyFontSize };
	}
	return {
		pageIndex,
		includeReferences: true,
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
export function structureDocument(spans: DocSpans, observe: (extracted: Extracted, pageIndex: number, result: PageStructure) => void, options: { refine?: RefineMode; refiners?: RefinerSet } = {}): void {
	// 5.1: the plugin samples long documents; so does the corpus tool.
	const sample = documentStyleSample(spans.pages.length);
	const style = buildSampledDocumentStyle(sample, sample.map(i => spans.pages[i]!).map(p => (NO_ORIGIN ? p : { ...p, items: normalizeItems(p.items, p.origin) })), spans.pages.length);
	let started = false;
	spans.pages.forEach((page, pageIndex) => {
		const segs = spans.edges?.[pageIndex];
		const grids: { grid?: BorderGrid | null; grids?: BorderGrid[] } = segs?.length
			? { grid: borderGrid(segs, { pageHeight: page.pageHeight }), grids: borderGrids(segs, { pageHeight: page.pageHeight }) } : {};
		// Copied first: callers must see the runs as extracted, whatever the pipeline does to its input.
		const extracted = page.items.map(i => ({ text: i.text, rect: [...i.rect] as [number, number, number, number] }));
		const images = spans.images?.[pageIndex];
		// TRACE 6.0 (C2): the plugin hands every painted segment to the legend pass
		// (textExtractor: legendSegmentsPdf); the tools did not, so chart legends
		// were scored as the plugin never builds them.
		const legends = segs ? { legendSegmentsPdf: segs } : {};
		const result = structureSpanPage(NO_ORIGIN ? { ...page, origin: undefined } : page, { ...contextFor(pageIndex, style, started), ...grids, ...legends, ...(images?.length ? { obstacles: images } : {}), ...(options.refine ? { refine: options.refine, refiners: options.refiners } : {}) });
		started ||= result.referencesStarted;
		observe(extracted, pageIndex, result);
	});
}

/**
 * TRACE P1.7: one job per page with the document-style context the plugin uses
 * (order-independent), so a benchmark can run pages in any order.
 */
export function pageJobs(spans: DocSpans): { doc: string; pageIndex: number; runs: number; run: () => PageStructure }[] {
	const sample = documentStyleSample(spans.pages.length);
	const style = buildSampledDocumentStyle(sample, sample.map(i => spans.pages[i]!).map(p => ({ ...p, items: normalizeItems(p.items, p.origin) })), spans.pages.length);
	return spans.pages.map((page, pageIndex) => {
		const segs = spans.edges?.[pageIndex];
		const grids: { grid?: BorderGrid | null; grids?: BorderGrid[] } = segs?.length
			? { grid: borderGrid(segs, { pageHeight: page.pageHeight }), grids: borderGrids(segs, { pageHeight: page.pageHeight }) }
			: {};
		const images = spans.images?.[pageIndex];
		const context = { ...contextFor(pageIndex, style, false), ...grids, ...(segs ? { legendSegmentsPdf: segs } : {}), ...(images?.length ? { obstacles: images } : {}) };
		return { doc: spans.doc, pageIndex, runs: page.items.length, run: () => structureSpanPage(page, context) };
	});
}
