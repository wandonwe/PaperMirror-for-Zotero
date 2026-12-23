/**
 * TRACE B1 · labels inside a figure image: the leader-line callouts of a
 * diagram, a panel's small title, an axis title. The rules drop every run
 * inside an image (reason 'inside-image'), so these stayed in the source
 * language (2757 p2: "Tunica media", "Basement membrane", "Hypertrophic
 * remodelling").
 *
 * The refiner takes the dropped runs back as short labels, one block per
 * label, at the label's own place. Only words are taken: tick values, panel
 * letters ("a", "1A"), side marks ("R", "L") and p-values stay dropped, and
 * so does text set larger than the body (a title or running head printed over
 * a banner or logo is not a label; 2775 p1, 3165). A label block carries
 * `figureLabel` and `imageTextRegionPdf` (its own bounds): the overlay places
 * it only where the image is plain paper around the label, else it stays in
 * the original.
 */
import type { SourceBlock } from '../../types/models';
import type { RefineInput, RefineProposal, RefineRun, SingleRefiner, Rect } from './types';

/** A word of three letters or more; numbers, single letters and "1A" are not labels. */
const WORD = /\p{L}{3,}/u;
const P_VALUE = /^\s*p\s*[<=>≤≥]/i;
const STAMP = /^\s*journal\s+pre-?proof\s*$/i;
/** A line ending in one of these runs on; so does a line after a hyphen. */
const RUNS_ON = /(?:\b(?:of|and|or|in|to|the|for|with|by|on|at|from|a|an)|[-–,/])\s*$/i;

export function isLabelText(text: string): boolean {
	const t = text.trim();
	return WORD.test(t) && !P_VALUE.test(t) && !STAMP.test(t);
}

const size = (r: RefineRun) => r.fontSize ?? r.rect[3] - r.rect[1];

interface Line {
	runs: RefineRun[];
	rect: Rect;
	text: string;
	size: number;
}

/** Runs side by side: a space only where the gap is one (a split first letter, "p ortal", is not). */
function joinRuns(runs: readonly RefineRun[], s: number): string {
	let text = '';
	runs.forEach((r, i) => {
		const t = r.text.trim();
		const gap = i ? r.rect[0] - runs[i - 1]!.rect[2] : 0;
		text += i && (gap > s * 0.15 || /\s$/.test(runs[i - 1]!.text) || /^\s/.test(r.text)) ? ' ' + t : t;
	});
	return text;
}

/** Runs on one baseline, close enough to read as one phrase. */
export function labelLines(runs: readonly RefineRun[]): Line[] {
	const sorted = [...runs].sort((a, b) => b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
	const lines: Line[] = [];
	for (const r of sorted) {
		const s = size(r);
		const line = lines.find(l =>
			Math.abs(l.rect[1] - r.rect[1]) <= s * 0.3 && Math.abs(l.size - s) <= s * 0.2 &&
			r.rect[0] - l.rect[2] <= s * 1.2 && l.rect[0] - r.rect[2] <= s * 1.2
		);
		if (line) {
			line.runs.push(r);
			line.runs.sort((a, b) => a.rect[0] - b.rect[0]);
			line.rect = [
				Math.min(line.rect[0], r.rect[0]),
				Math.min(line.rect[1], r.rect[1]),
				Math.max(line.rect[2], r.rect[2]),
				Math.max(line.rect[3], r.rect[3])
			];
			line.text = joinRuns(line.runs, s);
		}
		else lines.push({ runs: [r], rect: [...r.rect] as Rect, text: r.text.trim(), size: s });
	}
	return lines;
}

/**
 * Lines into labels: a line joins the one above when it sits right under it
 * (gap under half a line), shares its left edge or centre, has the same size,
 * and reads on — it starts in lower case or with "(", or the line above ends
 * in a hyphen, comma or a little word ("Thickening of / basement membrane").
 * A capitalised line under another starts a label of its own ("Internal
 * elastic layer" above "Endothelium").
 */
export function labelGroups(lines: readonly Line[]): Line[][] {
	const sorted = [...lines].sort((a, b) => b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
	const groups: Line[][] = [];
	for (const l of sorted) {
		const g = groups.find(g => {
			const last = g[g.length - 1]!;
			const gap = last.rect[1] - l.rect[3];
			const aligned = Math.abs(last.rect[0] - l.rect[0]) <= l.size * 0.8 ||
				Math.abs((last.rect[0] + last.rect[2]) / 2 - (l.rect[0] + l.rect[2]) / 2) <= l.size * 0.8;
			const readsOn = /^[\p{Ll}(]/u.test(l.text) || RUNS_ON.test(last.text);
			return gap >= -l.size * 0.3 && gap <= l.size * 0.5 && aligned && Math.abs(last.size - l.size) <= l.size * 0.2 && readsOn;
		});
		if (g) g.push(l);
		else groups.push([l]);
	}
	return groups;
}

function joinLines(lines: readonly Line[]): string {
	let text = '';
	for (const l of lines) {
		if (!text) text = l.text;
		else if (/\p{Ll}-$/u.test(text)) text = text.slice(0, -1) + l.text;
		else text += ' ' + l.text;
	}
	return text;
}

/** The size most of the page's own text is set in (by characters). */
export function pageBodySize(input: RefineInput): number {
	const sizes: [number, number][] = input.blocks.filter(b => b.fontSize && b.type === 'paragraph').map(b => [b.fontSize!, b.sourceText.length]);
	if (!sizes.length) return 0;
	sizes.sort((a, b) => a[0] - b[0]);
	const half = sizes.reduce((n, [, w]) => n + w, 0) / 2;
	let seen = 0;
	for (const [s, w] of sizes) if ((seen += w) >= half) return s;
	return sizes[sizes.length - 1]![0];
}

export function figureLabelBlocks(input: RefineInput): SourceBlock[] {
	const dropped = new Set((input.drops ?? []).filter(d => d.reason === 'inside-image').map(d => d.sid));
	const runs = input.runs.filter(r => dropped.has(r.sid) && r.text.trim());
	if (!runs.length) return [];
	const body = pageBodySize(input);
	// Larger than the body: a title or head over a banner, not a label.
	const small = runs.filter(r => !body || size(r) <= body * 1.05);
	const blocks: SourceBlock[] = [];
	for (const g of labelGroups(labelLines(small))) {
		const text = joinLines(g);
		if (!isLabelText(text)) continue;
		const lines = g.map(l => l.rect);
		const bounds: Rect = [
			Math.min(...lines.map(r => r[0])),
			Math.min(...lines.map(r => r[1])),
			Math.max(...lines.map(r => r[2])),
			Math.max(...lines.map(r => r[3]))
		];
		blocks.push(
			{
				id: `p${input.pageIndex}-fig-${blocks.length}`,
				pageIndex: input.pageIndex,
				order: 0,
				type: 'paragraph',
				sourceText: text,
				sourceSpanIds: g.flatMap(l => l.runs.map(r => r.sid)).sort((a, b) => a - b),
				lineRectsPdf: lines,
				fontSize: g[0]!.size,
				translationMode: 'translate',
				figureLabel: true,
				imageTextRegionPdf: bounds,
				boundingBox: { x: bounds[0], y: input.pageHeight - bounds[3], width: bounds[2] - bounds[0], height: bounds[3] - bounds[1] }
			} as SourceBlock
		);
	}
	// Top to bottom, left to right: the order a reader scans the figure in.
	return blocks.sort((a, b) => b.lineRectsPdf![0]![3] - a.lineRectsPdf![0]![3] || a.lineRectsPdf![0]![0] - b.lineRectsPdf![0]![0]).map((b, i) => ({
		...b,
		id: `p${input.pageIndex}-fig-${i}`
	}));
}

/**
 * Where the labels are read: before the first page block (in reading order)
 * that lies below the figure's labels and under their width — usually the
 * figure's caption, else the text that follows the figure.
 */
export function firstBelow(page: readonly SourceBlock[], labels: readonly SourceBlock[]): string | undefined {
	const rects = labels.flatMap(b => (b.lineRectsPdf ?? []) as Rect[]);
	if (!rects.length) return undefined;
	const x0 = Math.min(...rects.map(r => r[0])), x1 = Math.max(...rects.map(r => r[2])), bottom = Math.min(...rects.map(r => r[1]));
	return page.find(b => {
		const ls = (b.lineRectsPdf ?? []) as Rect[];
		if (!ls.length) return false;
		const top = Math.max(...ls.map(r => r[3])), bx0 = Math.min(...ls.map(r => r[0])), bx1 = Math.max(...ls.map(r => r[2]));
		return top <= bottom && bx0 < x1 && bx1 > x0;
	})?.id;
}

export const figureLabelRefiner: SingleRefiner = {
	id: 'figure-labels',
	version: 1,
	applies: input => (input.drops ?? []).some(d => d.reason === 'inside-image'),
	refine(input): RefineProposal | null {
		const blocks = figureLabelBlocks(input);
		if (!blocks.length) return null;
		const before = firstBelow(input.blocks, blocks);
		return { scope: blocks.flatMap(b => b.sourceSpanIds ?? []), blocks, ...(before ? { before } : {}), note: `${blocks.length} figure labels` };
	}
};
