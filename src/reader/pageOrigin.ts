/**
 * 裁剪框原点 (5.2, 审核 B-N2): pdf.js reports text in PDF user space, but a page
 * whose crop box does not start at (0, 0) — [9,9], [36,36], [42,47] in the
 * corpus — has its content offset by that origin. The structure heuristics
 * judge positions as fractions of [0, pageWidth] × [0, pageHeight] (header and
 * footer bands, page numbers, the references heading), so on such pages they
 * misread the bottom band and split or merged the wrong lines.
 *
 * Contract: the structure layer works on origin-normalised geometry. Inputs in
 * user space are shifted by −origin on the way in, and every PDF-space field of
 * the resulting blocks is shifted back, so the display and export (which map
 * user space through the pdf.js viewport) are unchanged. Top-down values
 * (boundingBox.y, BorderGrid rows/top — computed as pageHeight − y) move the
 * other way. Pure.
 */
import type { SourceBlock } from '../types/models';
import type { BorderGrid } from './tableBorders';

type Rect = [number, number, number, number];
export type Origin = [number, number];

export function hasOrigin(origin: Origin | undefined): origin is Origin {
	return !!origin && (origin[0] !== 0 || origin[1] !== 0) && origin.every(Number.isFinite);
}

/** A PDF-space rect moved by (dx, dy). */
export function shiftRect(r: Rect, dx: number, dy: number): Rect {
	return [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy];
}

/** A top-down border grid moved by dx and by dy in PDF space (−dy top-down). */
export function shiftGrid(g: BorderGrid, dx: number, dy: number): BorderGrid {
	return {
		...g,
		columns: g.columns.map(x => x + dx),
		rows: g.rows.map(y => y - dy),
		region: { ...g.region, left: g.region.left + dx, top: g.region.top - dy }
	};
}

/** Every PDF-space field of a block moved by (dx, dy). */
export function shiftBlock(b: SourceBlock, dx: number, dy: number): SourceBlock {
	const out: SourceBlock = { ...b };
	const rects = (list: Rect[] | undefined): Rect[] | undefined => list?.map(r => shiftRect(r, dx, dy));
	if (b.lineRectsPdf) out.lineRectsPdf = rects(b.lineRectsPdf);
	if (b.layoutBarriersPdf) out.layoutBarriersPdf = rects(b.layoutBarriersPdf);
	if (b.regionParagraphs) out.regionParagraphs = b.regionParagraphs.map(p => ({ ...p, lineRectsPdf: rects(p.lineRectsPdf)! }));
	if (b.tableRectPdf) out.tableRectPdf = shiftRect(b.tableRectPdf, dx, dy);
	if (b.imageTextRegionPdf) out.imageTextRegionPdf = shiftRect(b.imageTextRegionPdf, dx, dy);
	if (b.tableContentRectPdf) out.tableContentRectPdf = shiftRect(b.tableContentRectPdf, dx, dy);
	if (b.sourceRegion) {
		out.sourceRegion = { ...b.sourceRegion, boundsPdf: shiftRect(b.sourceRegion.boundsPdf, dx, dy) };
		if (b.sourceRegion.markerPdf) out.sourceRegion.markerPdf = shiftRect(b.sourceRegion.markerPdf, dx, dy);
	}
	if (b.boundingBox) out.boundingBox = { ...b.boundingBox, x: b.boundingBox.x + dx, y: b.boundingBox.y - dy };
	return out;
}

/** Items of a page moved to the origin (for the structure layer and the document style). */
export function normalizeItems<T extends { rect: Rect }>(items: T[], origin: Origin | undefined): T[] {
	if (!hasOrigin(origin)) return items;
	return items.map(i => ({ ...i, rect: shiftRect(i.rect, -origin[0], -origin[1]) }));
}
