/**
 * The corpus tool's extraction and per-document pipeline, shared with the
 * evaluation command (scripts/eval) so both run exactly the same code.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { structureSpanPage, type PageStructure } from '../../src/reader/pagePipeline';
import { buildSampledDocumentStyle, documentStyleSample, type DocumentStyle } from '../../src/reader/documentStyle';
import { borderGrid, borderGrids, type BorderGrid, type Segment } from '../../src/reader/tableBorders';
import { normalizeItems } from '../../src/reader/pageOrigin';
import type { PdfRect } from '../../src/reader/imageObstacles';
import type { RefineMode } from '../../src/reader/refine/types';
import type { RefinerSet } from '../../src/reader/refine/registry';
// TRACE 6.0 (iOS M2b): the reading and structuring moved to src/ (shared with the iOS reader).
import {
	documentPageContext,
	readDocumentEdges,
	readDocumentImages,
	readDocumentSpans,
	structureDocumentSpans,
	type ContextMode,
	type DocSpans,
	type Extracted,
	type PdfjsDocument
} from '../../src/reader/pdfDocumentStructure';
export type { DocSpans, Extracted };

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
	const out = await readDocumentSpans(doc, await openPdf(pdf));
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

/** 每页的绘图线段(与插件 getPageEdgesPdf 同一套解析),缓存在 <out>/edges/。 */
export async function readEdges(pdf: string, cacheDir: string): Promise<Segment[][]> {
	const doc = basename(pdf).replace(/\.pdf$/i, '');
	const cache = join(cacheDir, `${doc}.json`);
	if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8')) as Segment[][];
	const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const out = await readDocumentEdges(await openPdf(pdf), OPS as unknown as Record<string, number>);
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
	const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const out = await readDocumentImages(await openPdf(pdf), OPS as unknown as Record<string, number>);
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

const CONTEXT = (arg('context') ?? 'style') as ContextMode;
/** 5.2: --no-origin reproduces the pre-5.2 handling of a crop box origin (for comparison). */
const NO_ORIGIN = process.argv.includes('--no-origin');
const contextFor = (pageIndex: number, style: DocumentStyle, startedSoFar: boolean) => documentPageContext(pageIndex, style, startedSoFar, CONTEXT);

/** The tools open PDFs as before: with system fonts, quietly. */
async function openPdf(pdf: string): Promise<PdfjsDocument> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	return (await getDocument({ data: new Uint8Array(readFileSync(pdf)), useSystemFonts: true, verbosity: 0 }).promise) as unknown as PdfjsDocument;
}

/** Every page of one document through the plugin's pipeline (src/reader/pdfDocumentStructure.ts), with the tools' --context / --no-origin. */
export function structureDocument(spans: DocSpans, observe: (extracted: Extracted, pageIndex: number, result: PageStructure) => void, options: { refine?: RefineMode; refiners?: RefinerSet } = {}): void {
	structureDocumentSpans(spans, observe, { ...options, context: CONTEXT, noOrigin: NO_ORIGIN });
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
