/**
 * Pure geometry/text logic for the on-page translation overlay.
 *
 * A paragraph's per-line rects are grouped into "runs" — maximal sequences of
 * consecutive lines that share a column and flow downward. A single-column
 * paragraph yields one run; a paragraph that wraps from the bottom of the left
 * column to the top of the right column yields two. Each run becomes one
 * overlay box, so the translation never gets painted across the gutter.
 *
 * No DOM, no Zotero APIs — fully unit-testable.
 */

/** Raw PDF rect: [x1, y1, x2, y2], origin bottom-left. */
export type PdfRect = [number, number, number, number];

export interface OverlayRun {
	/** Union rect of the lines in this run (PDF coords). */
	rect: PdfRect;
	/**
	 * The individual source line rects making up this run.
	 *
	 * The mask is painted from THESE, one small rectangle per line — never from
	 * the union. A union rect covers the ragged tail of the last line, the
	 * indent of the first, and any inline artwork the paragraph flows around;
	 * painting it is what makes an overlay look like a sticker slapped over the
	 * page instead of a translation of it.
	 */
	lines: PdfRect[];
	/** Number of source lines the run covers — used to weight text splitting. */
	lineCount: number;
	/** Total glyph area, a better weight than line count for ragged text. */
	area: number;
}

function union(a: PdfRect, b: PdfRect): PdfRect {
	return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

function area(rect: PdfRect): number {
	return Math.max(0, rect[2] - rect[0]) * Math.max(0, rect[3] - rect[1]);
}

/**
 * Group consecutive line rects into column runs.
 *
 * A new run starts when the next line is not a plain "wrap to the next line in
 * the same column": either it moves right by more than half the current run's
 * width (column switch) or it jumps upward instead of downward.
 */
/**
 * Put a block's line rects into reading order before they are grouped.
 *
 * The rects arrive from whichever extraction path ran, and one of them can
 * hand back a column bottom-to-top. Grouping trusts the sequence — every line
 * then looks like an upward jump, every line becomes its own run, and the
 * translation gets sliced into one fragment per source line. That is the
 * shredded-paragraph look. Detect the reversal by counting which way
 * consecutive lines actually travel, and flip the whole list if the answer is
 * "upward"; a genuine two-column flow still travels downward within each
 * column and is untouched.
 */
export function normalizeReadingOrder(lineRects: PdfRect[]): PdfRect[] {
	if (lineRects.length < 3) {
		return lineRects;
	}
	let down = 0;
	let up = 0;
	for (let i = 1; i < lineRects.length; i++) {
		const prev = lineRects[i - 1]!;
		const cur = lineRects[i]!;
		const lineHeight = Math.max(1, prev[3] - prev[1]);
		const delta = cur[3] - prev[3];
		if (Math.abs(delta) < lineHeight * 0.3) {
			continue; // same line, split into pieces
		}
		if (delta < 0) {
			down++;
		}
		else {
			up++;
		}
	}
	return up > down ? [...lineRects].reverse() : lineRects;
}

export function groupLineRects(inputRects: PdfRect[]): OverlayRun[] {
	const lineRects = normalizeReadingOrder(inputRects);
	const runs: OverlayRun[] = [];
	let current: PdfRect | null = null;
	let count = 0;
	let glyphArea = 0;
	let previous: PdfRect | null = null;
	let members: PdfRect[] = [];

	const flush = (): void => {
		if (current) {
			runs.push({ rect: current, lines: members, lineCount: count, area: glyphArea });
		}
		current = null;
		count = 0;
		glyphArea = 0;
		members = [];
	};

	for (const rect of lineRects) {
		if (!rect || !Number.isFinite(rect[0])) {
			continue;
		}
		if (current && previous) {
			const runWidth = Math.max(1, current[2] - current[0]);
			// Column switch: the line starts well to the right of the run's left edge
			const movedToNewColumn = rect[0] > current[0] + runWidth * 0.5;
			// Reading order goes downward; an upward jump means a new column/section
			const jumpedUp = rect[3] > previous[3] + (previous[3] - previous[1]) * 0.5;
			if (movedToNewColumn || jumpedUp) {
				flush();
			}
		}
		current = current ? union(current, rect) : [...rect] as PdfRect;
		members.push([...rect] as PdfRect);
		count++;
		glyphArea += area(rect);
		previous = rect;
	}
	flush();
	return runs;
}

/**
 * Convert a PDF rect to CSS pixels inside a rendered page, using the two
 * corner points produced by PDF.js's viewport transform (which already
 * accounts for scale and rotation).
 */
export function rectToCssBox(
	topLeft: [number, number],
	bottomRight: [number, number],
	padding = 0
): { left: number; top: number; width: number; height: number } {
	const left = Math.min(topLeft[0], bottomRight[0]) - padding;
	const top = Math.min(topLeft[1], bottomRight[1]) - padding;
	const width = Math.abs(bottomRight[0] - topLeft[0]) + padding * 2;
	const height = Math.abs(bottomRight[1] - topLeft[1]) + padding * 2;
	return { left, top, width, height };
}
