/**
 * TRACE 6.0 (iOS review 12-26) · the running text of a page, in reading order:
 * what the reading view sets in one column. Everything else on the page
 * (tables, figures and their labels, turned text) is shown as it is printed.
 *
 * The pipeline's own block order serves translation, where a paragraph out of
 * turn costs nothing: read one after another its blocks go back and forth
 * between the columns on every fourth page of the gold set. Here the page is
 * cut as a reader reads it: at what spans the columns, then column by column.
 */
import type { SourceBlock } from '../types/models';

/** Text to be read on, not part of a table or a figure. */
export function isRunningText(b: SourceBlock): boolean {
	return (b.type === 'title' || b.type === 'heading' || b.type === 'paragraph' || b.type === 'list')
		&& b.tableRow === undefined && !b.imageTextRegionPdf && !b.textTurn && b.sourceText.trim().length > 0;
}

export interface Box {
	left: number;
	right: number;
	/** Downwards. */
	top: number;
	bottom: number;
}

/**
 * Where a block starts: the part of it in its first column (a paragraph that goes on in the next column
 * has one box around both). Raw PDF y goes up, so it is turned here.
 */
export function startBox(b: SourceBlock): Box | undefined {
	const lines = (b.lineRectsPdf ?? []).filter(r => r[2] > r[0] && r[3] > r[1]);
	if (!lines.length) {
		return b.boundingBox &&
			{ left: b.boundingBox.x, right: b.boundingBox.x + b.boundingBox.width, top: b.boundingBox.y, bottom: b.boundingBox.y + b.boundingBox.height };
	}
	const box: Box = { left: lines[0]![0], right: lines[0]![2], top: -lines[0]![3], bottom: -lines[0]![1] };
	for (const r of lines.slice(1)) {
		// The next column: up again, and beside what came before.
		if (-r[3] < box.bottom - (r[3] - r[1]) * 1.5 && (r[0] >= box.right - 2 || r[2] <= box.left + 2)) break;
		box.left = Math.min(box.left, r[0]);
		box.right = Math.max(box.right, r[2]);
		box.top = Math.min(box.top, -r[3]);
		box.bottom = Math.max(box.bottom, -r[1]);
	}
	return box;
}

/** How far a block may reach over a gutter (hanging punctuation, a wide last word). */
const SLACK = 3;
/** Columns stand beside each other for at least two lines or so. */
const MIN_BESIDE = 18;

interface Gutter {
	x: number;
	/** The height of what crosses it. */
	crossing: number;
}

/** The gutter that the least text crosses, if there is text side by side of it. */
function gutter(boxes: readonly Box[]): Gutter | undefined {
	let best: (Gutter & { score: number }) | undefined;
	for (const x of new Set(boxes.map(b => b.left))) {
		const left = boxes.filter(b => b.right <= x + SLACK), right = boxes.filter(b => b.left >= x - SLACK);
		if (!left.length || !right.length) continue;
		// How much text stands beside other text: height shared by the two sides.
		let beside = 0;
		for (const l of left) for (const r of right) beside += Math.max(0, Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top));
		if (beside < MIN_BESIDE) continue;
		const crossing = boxes.filter(b => b.left < x - SLACK && b.right > x + SLACK).reduce((n, b) => n + b.bottom - b.top, 0);
		if (!best || beside - crossing > best.score) best = { x, crossing, score: beside - crossing };
	}
	return best;
}

/** Indices of the boxes, in reading order. `dividers`: pictures; one across both columns parts what is above it from what is below. */
export function readingOrderOf(boxes: readonly Box[], dividers: readonly Box[] = []): number[] {
	const all = [...boxes, ...dividers];
	const middle = (i: number): number => (all[i]!.top + all[i]!.bottom) / 2;
	const cut = (ids: number[]): number[] => {
		if (ids.length < 2) return ids;
		const g = gutter(ids.map(i => all[i]!));
		const down = (): number[] => [...ids].sort((a, b) => all[a]!.top - all[b]!.top || all[a]!.left - all[b]!.left);
		if (!g) return down();
		const { x } = g;
		if (g.crossing > 0) {
			// Two columns above, three below: parted where nothing stands across, if either part then has cleaner columns.
			const sorted = [...ids].sort((a, b) => all[a]!.top - all[b]!.top);
			let reach = -Infinity, best: { at: number; crossing: number } | undefined;
			sorted.forEach((id, k) => {
				if (k && all[id]!.top >= reach - 1) {
					const a = gutter(sorted.slice(0, k).map(i => all[i]!)), b = gutter(sorted.slice(k).map(i => all[i]!));
					const crossing = (a?.crossing ?? 0) + (b?.crossing ?? 0);
					if (a && b && crossing < g.crossing && (!best || crossing < best.crossing)) best = { at: k, crossing };
				}
				reach = Math.max(reach, all[id]!.bottom);
			});
			if (best) return [...cut(sorted.slice(0, best.at)), ...cut(sorted.slice(best.at))];
		}
		const across = ids.filter(i => all[i]!.left < x - SLACK && all[i]!.right > x + SLACK).sort((a, b) => all[a]!.top - all[b]!.top);
		const out: number[] = [];
		let rest = ids.filter(i => !across.includes(i));
		const sides = (part: number[]): void => {
			const l = part.filter(i => all[i]!.right <= x + SLACK);
			out.push(...cut(l), ...cut(part.filter(i => !l.includes(i))));
		};
		for (const a of across) {
			const above = rest.filter(i => middle(i) < middle(a));
			sides(above);
			out.push(a);
			rest = rest.filter(i => !above.includes(i));
		}
		sides(rest);
		return out;
	};
	return cut(all.map((_, i) => i)).filter(i => i < boxes.length);
}

/** The words of a running head or a page number, the same from page to page. */
const furnitureKey = (t: string): string => t.toLowerCase().replace(/\d+/g, '#').replace(/[^\p{L}#]+/gu, '');

/**
 * What stands at the edge of page after page — journal, authors, page number: not read. By page index, the ids.
 * `heights`: each page's height in points.
 */
export function runningHeads(pages: readonly (readonly SourceBlock[])[], heights: readonly number[]): Set<string>[] {
	const edge = pages.map((blocks, i) => {
		const h = heights[i] ?? 792;
		return blocks.filter(b => {
			const o = b.boundingBox;
			return isRunningText(b) && o && b.sourceText.length < 600 && o.height < h * 0.08 && (o.y + o.height < h * 0.09 || o.y > h * 0.9);
		});
	});
	const on = new Map<string, Set<number>>();
	edge.forEach((bs, i) => bs.forEach(b => on.set(furnitureKey(b.sourceText), (on.get(furnitureKey(b.sourceText)) ?? new Set()).add(i))));
	return edge.map(bs =>
		new Set(
			bs.filter(b => {
				const k = furnitureKey(b.sourceText);
				// A number by itself is a page number, wherever it stands once.
				const times = on.get(k)?.size ?? 0;
				return times >= 3 || (times === 2 && b.sourceText.length < 140) || /^#?$/.test(k);
			}).map(b => b.id)
		)
	);
}

export function runningText(
	blocks: readonly SourceBlock[],
	images: readonly (readonly [number, number, number, number])[] = [],
	heads: ReadonlySet<string> = new Set()
): SourceBlock[] {
	const placed = blocks.filter(b => isRunningText(b) && !heads.has(b.id)).flatMap(b => {
		const box = startBox(b);
		return box ? [{ b, box }] : [];
	});
	return readingOrderOf(
		placed.map(p => p.box),
		images.filter(r => r[2] - r[0] > 40 && r[3] - r[1] > 40).map(r => ({ left: r[0], right: r[2], top: -r[3], bottom: -r[1] }))
	).map(i => placed[i]!.b);
}

/**
 * A page whose paragraphs were not put together — line after line a block of its own, broken in mid-sentence —
 * reads badly in one column: it is shown as printed.
 */
export function isBrokenUp(text: readonly SourceBlock[]): boolean {
	const lines = text.filter(b =>
		(b.type === 'paragraph' || b.type === 'list') && !b.isReference && (b.lineRectsPdf?.length ?? 0) === 1 && b.sourceText.length > 20
	);
	const cut = lines.filter(b => !/[.!?:;)\]。！？：；]["'”’]?\s*$/.test(b.sourceText.trim()));
	const all = text.filter(b => (b.type === 'paragraph' || b.type === 'list') && !b.isReference);
	return cut.length >= 6 && cut.length > all.length * 0.4;
}
