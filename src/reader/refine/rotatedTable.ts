/**
 * TRACE B2 · a table printed sideways on an upright page (2897 p15, 3386 p9,
 * 3145 p20). Its runs are dropped from extraction (spanBlockBuilder,
 * reason 'rotated-table'), so the whole table stayed in the source language.
 *
 * The refiner turns those runs upright — a quarter turn, so the table's lines
 * run left to right again — and gives them to the same page pipeline as any
 * upright page: caption, header, cells and notes come out of the rules that
 * are tuned on upright tables. The resulting blocks are turned back onto the
 * page and carry `textTurn`, so the overlay sets their translation sideways.
 *
 * Direction: text read bottom-to-top (turned a quarter counter-clockwise) has
 * its first line on the left; text read top-to-bottom has it on the right.
 * The table's "Table N" label sits on the first line, so the side it is on
 * says which way the table is turned; without a label, counter-clockwise (the
 * usual landscape table).
 */
import type { SourceBlock } from '../../types/models';
import type { SpanItem } from '../spanTypes';
import { structureSpanPage } from '../pagePipeline';
import { ROTATED_TABLE_MIN_CHARS } from '../spanBlockBuilder';
import type { RefineInput, RefineProposal, RefineRun, Refiner, Rect } from './types';

export type Turn = 90 | 270;

const LABEL = /^\s*(?:supplementary\s+)?(?:table|tab\.?)\s*[A-Z]?\d|^\s*T\s*A\s*B\s*L\s*E\s*\d/i;

export function rotatedRuns(input: RefineInput): RefineRun[] {
	const dropped = new Set((input.drops ?? []).filter(d => d.reason === 'rotated-table').map(d => d.sid));
	return input.runs.filter(r => dropped.has(r.sid) && r.text.trim());
}

/** 90: read bottom-to-top (first line on the left); 270: top-to-bottom. */
export function turnOf(runs: readonly RefineRun[]): Turn {
	const label = runs.find(r => LABEL.test(r.text));
	if (!label) return 90;
	const xs = runs.map(r => (r.rect[0] + r.rect[2]) / 2);
	const lo = Math.min(...xs), hi = Math.max(...xs), x = (label.rect[0] + label.rect[2]) / 2;
	return x - lo <= hi - x ? 90 : 270;
}

/** The quarter turn that sets the table upright, and back. */
export function frame(runs: readonly RefineRun[], turn: Turn) {
	// A page margin as wide as a real one: a short line at the very edge of a
	// tight frame reads as a running head ("Table 1" alone above the caption, 2897).
	const m = 72;
	const x0 = Math.min(...runs.map(r => r.rect[0])) - m, x1 = Math.max(...runs.map(r => r.rect[2])) + m;
	const y0 = Math.min(...runs.map(r => r.rect[1])) - m, y1 = Math.max(...runs.map(r => r.rect[3])) + m;
	const width = y1 - y0, height = x1 - x0;
	// 90: reading runs up the page (+y) → +x upright; lines advance right (+x) → down (−y upright).
	// 270: reading runs down (−y) → +x upright; lines advance left (−x) → down.
	const up = (r: Rect): Rect =>
		turn === 90 ? [r[1] - y0, x1 - r[2], r[3] - y0, x1 - r[0]] : [y1 - r[3], r[0] - x0, y1 - r[1], r[2] - x0];
	const back = (r: Rect): Rect =>
		turn === 90 ? [x1 - r[3], r[0] + y0, x1 - r[1], r[2] + y0] : [r[1] + x0, y1 - r[2], r[3] + x0, y1 - r[0]];
	return { width, height, up, back };
}

function turnBlock(b: SourceBlock, back: (r: Rect) => Rect, turn: Turn, pageIndex: number, n: number, frameHeight: number, pageHeight: number): SourceBlock {
	const out: SourceBlock = { ...b, id: `p${pageIndex}-rot-${n}`, pageIndex, textTurn: turn };
	if (b.lineRectsPdf) out.lineRectsPdf = b.lineRectsPdf.map(r => back(r as Rect));
	if (b.tableRectPdf) out.tableRectPdf = back(b.tableRectPdf as Rect);
	if (b.tableContentRectPdf) out.tableContentRectPdf = back(b.tableContentRectPdf as Rect);
	if (b.imageTextRegionPdf) out.imageTextRegionPdf = back(b.imageTextRegionPdf as Rect);
	if (b.layoutBarriersPdf) out.layoutBarriersPdf = b.layoutBarriersPdf.map(r => back(r as Rect));
	if (b.regionParagraphs) out.regionParagraphs = b.regionParagraphs.map(g => ({ ...g, lineRectsPdf: g.lineRectsPdf.map(r => back(r as Rect)) }));
	if (b.sourceRegion) out.sourceRegion = { ...b.sourceRegion, id: `${b.sourceRegion.id}-rot`, boundsPdf: back(b.sourceRegion.boundsPdf as Rect) };
	if (b.boundingBox) {
		// The box is measured from the top (y down): up the frame, turned, down the page again.
		const { x, y, width, height } = b.boundingBox;
		const r = back([x, frameHeight - y - height, x + width, frameHeight - y]);
		out.boundingBox = { x: r[0], y: pageHeight - r[3], width: r[2] - r[0], height: r[3] - r[1] };
	}
	if (b.tableId !== undefined) out.tableId = `rot-${b.tableId}`;
	// Reading position and page column are re-stamped by the page; the table keeps its own rows and columns.
	delete out.column;
	delete out.moduleId;
	return out;
}

/**
 * Upright reading order: what stands above the table (label, caption), the
 * cells row by row, then what stands below (notes). A page of one table has no
 * body columns, but the page rules may still read it as two.
 */
export function readingOrder(blocks: readonly SourceBlock[]): SourceBlock[] {
	const top = (b: SourceBlock) => Math.max(...((b.lineRectsPdf ?? []) as Rect[]).map(r => r[3]), -Infinity);
	const cells = blocks.filter(b => b.tableRow !== undefined && b.tableCol !== undefined);
	const rest = blocks.filter(b => !cells.includes(b)).sort((a, b) => top(b) - top(a));
	const tableTop = Math.max(...cells.map(top), -Infinity);
	cells.sort((a, b) => (a.tableId ?? '').localeCompare(b.tableId ?? '') || a.tableRow! - b.tableRow! || a.tableCol! - b.tableCol!);
	return [...rest.filter(b => top(b) > tableTop), ...cells, ...rest.filter(b => top(b) <= tableTop)];
}

/** The rotated table's blocks, set back on the page; null when there is none to read. */
export function rotatedTableBlocks(input: RefineInput): SourceBlock[] | null {
	const runs = rotatedRuns(input);
	const chars = runs.reduce((n, r) => n + r.text.replace(/\s+/g, '').length, 0);
	if (chars < ROTATED_TABLE_MIN_CHARS) return null;
	const turn = turnOf(runs);
	const f = frame(runs, turn);
	const items: SpanItem[] = runs.map(r => {
		const u = f.up(r.rect);
		// A run's font size is its height across the line: the box's width on the page.
		return { text: r.text, rect: u, fontSize: r.fontSize ?? u[3] - u[1], sid: r.sid, ...(r.bold ? { bold: true } : {}) };
	});
	const upright = structureSpanPage(
		{ items, pageWidth: f.width, pageHeight: f.height },
		{ pageIndex: input.pageIndex, includeReferences: false, referencesAlreadyStarted: false, bodyFontSize: 0, refine: 'off' }
	);
	const blocks = readingOrder(upright.blocks.filter(b => b.sourceSpanIds?.length));
	return blocks.length ? blocks.map((b, i) => turnBlock(b, f.back, turn, input.pageIndex, i, f.height, input.pageHeight)) : null;
}

export const rotatedTableRefiner: Refiner = {
	id: 'rotated-table',
	version: 1,
	applies: input => rotatedRuns(input).reduce((n, r) => n + r.text.replace(/\s+/g, '').length, 0) >= ROTATED_TABLE_MIN_CHARS,
	refine(input): RefineProposal | null {
		const blocks = rotatedTableBlocks(input);
		if (!blocks) return null;
		const cells = blocks.filter(b => b.tableId !== undefined).length;
		return { scope: [...new Set(blocks.flatMap(b => b.sourceSpanIds ?? []))], blocks, note: `turned ${blocks[0]!.textTurn}°: ${blocks.length} blocks, ${cells} table cells` };
	}
};
