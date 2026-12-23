/**
 * TRACE 6.0 (C2) · text inside a figure drawn with vector paths (a plot, a
 * channel diagram, a flow chart). Nothing marks such a figure as an image, so
 * the rules read its labels and tick values as a table (validation set: 278 of
 * 308 gold figure labels typed table, 22 paragraph).
 *
 * The page's painted segments are grouped into clusters; a cluster is a
 * figure when it carries drawing evidence a table does not have:
 *  - curves: slanted segments (data lines, arrows, crossing lines), or
 *  - axes: a long vertical and a long horizontal line meeting at a corner,
 *    with short tick marks along them.
 * Blocks lying (almost) wholly in the figure, with a margin for tick labels
 * and axis titles, are replaced: worded labels become `figureLabel` blocks
 * translated in place (as the raster figure-label refiner's are); numbers and
 * symbols (ticks, panel letters, p-values) are kept in the original. Captions,
 * references, protected blocks and long prose are never taken.
 */
import type { SourceBlock } from '../../types/models';
import { isProtected } from './gate';
import { isLabelText, labelGroups, labelLines, pageBodySize } from './figureLabels';
import type { RefineInput, RefineProposal, RefineRun, Refiner, Rect } from './types';

export interface FigureZone {
	rect: Rect;
	evidence: 'curves' | 'axes';
	segments: number;
	slanted: number;
}

const MIN_W = 50, MIN_H = 35, LINK = 5;

const len = (s: Rect) => Math.hypot(s[2] - s[0], s[3] - s[1]);
const slanted = (s: Rect) => {
	const a = Math.atan2(Math.abs(s[3] - s[1]), Math.abs(s[2] - s[0])) * 180 / Math.PI;
	return a > 8 && a < 82;
};
const box = (s: Rect): Rect => [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])];

/** Segments into clusters of touching (within LINK pt) segments: union–find over a coarse grid. */
function clusters(segs: readonly Rect[]): Rect[][] {
	const parent = segs.map((_, i) => i);
	const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]!));
	const cell = 24, grid = new Map<string, number[]>();
	const boxes = segs.map(box);
	boxes.forEach((b, i) => {
		for (let x = Math.floor((b[0] - LINK) / cell); x <= Math.floor((b[2] + LINK) / cell); x++) {
			for (let y = Math.floor((b[1] - LINK) / cell); y <= Math.floor((b[3] + LINK) / cell); y++) {
				const k = `${x},${y}`;
				for (const j of grid.get(k) ?? []) {
					const o = boxes[j]!;
					if (b[0] - LINK <= o[2] && o[0] - LINK <= b[2] && b[1] - LINK <= o[3] && o[1] - LINK <= b[3]) parent[find(i)] = find(j);
				}
				(grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
			}
		}
	});
	const out = new Map<number, Rect[]>();
	segs.forEach((s, i) => (out.get(find(i)) ?? out.set(find(i), []).get(find(i))!).push(s));
	return [...out.values()];
}

/** A long vertical and a long horizontal line meeting at a corner, with ≥3 ticks along them. */
function hasAxes(segs: readonly Rect[]): boolean {
	const v = segs.filter(s => Math.abs(s[2] - s[0]) < 0.8 && Math.abs(s[3] - s[1]) >= 40);
	const h = segs.filter(s => Math.abs(s[3] - s[1]) < 0.8 && Math.abs(s[2] - s[0]) >= 40);
	if (!v.length || !h.length) return false;
	const ends = (s: Rect) => [[s[0], s[1]], [s[2], s[3]]] as const;
	const corner = v.some(a => h.some(b => ends(a).some(p => ends(b).some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 3))));
	if (!corner) return false;
	// A tick touches its axis at one end and nothing at the other: a cell rectangle's
	// short side touches a rule at both ends (3244 p14, a 2×2 table drawn as filled
	// cells). Ticks are evenly spaced along their axis. Some are only 1.3 pt (3085).
	const horizontals = segs.filter(s => Math.abs(s[3] - s[1]) < 0.5 && Math.abs(s[2] - s[0]) > 8);
	const verticals = segs.filter(s => Math.abs(s[2] - s[0]) < 0.5 && Math.abs(s[3] - s[1]) > 8);
	const onH = (x: number, y: number) =>
		horizontals.some(a => Math.abs(y - a[1]) <= 0.5 && x >= Math.min(a[0], a[2]) - 0.5 && x <= Math.max(a[0], a[2]) + 0.5);
	const onV = (x: number, y: number) => verticals.some(a => Math.abs(x - a[0]) <= 0.5 && y >= Math.min(a[1], a[3]) - 0.5 && y <= Math.max(a[1], a[3]) + 0.5);
	const along = new Map<string, number[]>();
	for (const s of segs) {
		const l = len(s);
		if (l < 1 || l > 8) continue;
		const vertical = Math.abs(s[2] - s[0]) < 0.5, horizontal = Math.abs(s[3] - s[1]) < 0.5;
		if (vertical) {
			const axis = h.find(a =>
				Math.min(Math.abs(s[1] - a[1]), Math.abs(s[3] - a[1])) <= 1.5 && s[0] >= Math.min(a[0], a[2]) - 1 && s[0] <= Math.max(a[0], a[2]) + 1
			);
			if (!axis || (onH(s[0], s[1]) && onH(s[0], s[3]))) continue;
			const k = `h${h.indexOf(axis)}`;
			(along.get(k) ?? along.set(k, []).get(k)!).push(s[0]);
		}
		else if (horizontal) {
			const axis = v.find(a =>
				Math.min(Math.abs(s[0] - a[0]), Math.abs(s[2] - a[0])) <= 1.5 && s[1] >= Math.min(a[1], a[3]) - 1 && s[1] <= Math.max(a[1], a[3]) + 1
			);
			if (!axis || (onV(s[0], s[1]) && onV(s[2], s[1]))) continue;
			const k = `v${v.indexOf(axis)}`;
			(along.get(k) ?? along.set(k, []).get(k)!).push(s[1]);
		}
	}
	return [...along.values()].some(evenlySpaced);
}

/** At least 3 positions (deduplicated) whose gaps agree within 10%. */
export function evenlySpaced(positions: readonly number[]): boolean {
	const p = [...new Set(positions.map(x => Math.round(x * 10) / 10))].sort((a, b) => a - b);
	if (p.length < 3) return false;
	const gaps = p.slice(1).map((x, i) => x - p[i]!);
	const sorted = [...gaps].sort((a, b) => a - b), median = sorted[sorted.length >> 1]!;
	return median >= 1 && gaps.filter(g => Math.abs(g - median) <= median * 0.1).length >= 2;
}

/** The figures drawn on a page, from its painted segments (user space). */
export function figureZones(segments: readonly Rect[], pageWidth: number): FigureZone[] {
	const segs = segments.filter(s => s.every(Number.isFinite) && len(s) >= 0.5 && len(s) <= pageWidth * 0.85);
	const zones: FigureZone[] = [];
	for (const c of clusters(segs)) {
		if (c.length < 6) continue;
		const rect: Rect = [
			Math.min(...c.map(s => Math.min(s[0], s[2]))),
			Math.min(...c.map(s => Math.min(s[1], s[3]))),
			Math.max(...c.map(s => Math.max(s[0], s[2]))),
			Math.max(...c.map(s => Math.max(s[1], s[3])))
		];
		if (rect[2] - rect[0] < MIN_W || rect[3] - rect[1] < MIN_H) continue;
		const slant = c.filter(s => slanted(s) && len(s) >= 0.8);
		const slantLength = slant.reduce((n, s) => n + len(s), 0);
		const evidence = slant.length >= 6 && slantLength >= 40 ? 'curves' : hasAxes(c) ? 'axes' : null;
		if (evidence) zones.push({ rect, evidence, segments: c.length, slanted: slant.length });
	}
	return zones;
}

const center = (r: Rect) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2] as const;
const inside = (r: Rect, z: Rect) => {
	const [x, y] = center(r);
	return x >= z[0] && x <= z[2] && y >= z[1] && y <= z[3];
};
const grow = (z: Rect, m: number): Rect => [z[0] - m, z[1] - m, z[2] + m, z[3] + m];

/** Blocks a figure may take: not a caption, reference, protected block or prose. */
function takeable(b: SourceBlock): boolean {
	return !isProtected(b) && b.type !== 'caption' && !b.isReference && b.translationMode !== 'preserve' && !b.figureLabel;
}

/**
 * The blocks inside one figure: at least 80% of their characters lie in the
 * zone grown by a margin (tick labels and axis titles sit outside the axes),
 * and they are short (a label, not a paragraph running past the figure) unless
 * wholly inside the bare zone.
 */
export function blocksInFigure(input: RefineInput, zone: Rect, margin: number): SourceBlock[] {
	const runs = new Map(input.runs.map(r => [r.sid, r]));
	const outer = grow(zone, margin);
	return input.blocks.filter(b => {
		if (!takeable(b)) return false;
		const own = (b.sourceSpanIds ?? []).map(s => runs.get(s)).filter((r): r is RefineRun => !!r && !!r.text.trim());
		if (!own.length) return false;
		const chars = own.reduce((n, r) => n + r.text.trim().length, 0);
		const inOuter = own.filter(r => inside(r.rect, outer)).reduce((n, r) => n + r.text.trim().length, 0);
		if (inOuter < chars * 0.8) return false;
		const inBare = own.every(r => inside(r.rect, zone));
		return inBare || b.sourceText.length <= 160;
	});
}

const NUMERIC = /^[\s\d.,:;%±+\-–−×*/()[\]<>=≤≥|^°']*$/u;

function labelBlock(input: RefineInput, runs: RefineRun[][], k: number, translate: boolean): SourceBlock {
	const lines = runs.map(l => {
		const r = l.map(x => x.rect);
		return [Math.min(...r.map(x => x[0])), Math.min(...r.map(x => x[1])), Math.max(...r.map(x => x[2])), Math.max(...r.map(x => x[3]))] as Rect;
	});
	const bounds: Rect = [
		Math.min(...lines.map(r => r[0])),
		Math.min(...lines.map(r => r[1])),
		Math.max(...lines.map(r => r[2])),
		Math.max(...lines.map(r => r[3]))
	];
	const all = runs.flat();
	return {
		id: `p${input.pageIndex}-vfig-${k}`,
		pageIndex: input.pageIndex,
		order: 0,
		type: 'paragraph',
		sourceText: '',
		sourceSpanIds: all.map(r => r.sid).sort((a, b) => a - b),
		lineRectsPdf: lines,
		fontSize: all[0]!.fontSize ?? all[0]!.rect[3] - all[0]!.rect[1],
		boundingBox: { x: bounds[0], y: input.pageHeight - bounds[3], width: bounds[2] - bounds[0], height: bounds[3] - bounds[1] },
		...(translate ?
			{ translationMode: 'translate', figureLabel: true, imageTextRegionPdf: bounds } :
			{ translationMode: 'preserve', preserveReason: 'figure-text' })
	} as SourceBlock;
}

/** The labels of one stretch of taken blocks, as one proposal. */
function proposalFor(input: RefineInput, taken: readonly SourceBlock[], first: number): RefineProposal {
	const runs = new Map(input.runs.map(r => [r.sid, r]));
	const own = taken.flatMap(b => (b.sourceSpanIds ?? []).map(s => runs.get(s)).filter((r): r is RefineRun => !!r));
	const blocks: SourceBlock[] = [];
	for (const g of labelGroups(labelLines(own))) {
		const text = g.map(l => l.text).join(' ');
		const block = labelBlock(input, g.map(l => l.runs), 0, isLabelText(text) && !NUMERIC.test(text));
		block.sourceText = text;
		blocks.push(block);
	}
	// Runs the line grouping left out (empty text) still need a home: conservation.
	const held = new Set(blocks.flatMap(b => b.sourceSpanIds ?? []));
	const rest = own.filter(r => !held.has(r.sid));
	if (rest.length) {
		const b = labelBlock(input, [rest], 0, false);
		b.sourceText = rest.map(r => r.text).join(' ').trim();
		blocks.push(b);
	}
	const ordered = blocks.sort((a, b) => b.lineRectsPdf![0]![3] - a.lineRectsPdf![0]![3] || a.lineRectsPdf![0]![0] - b.lineRectsPdf![0]![0]).map((b, i) => ({
		...b,
		id: `p${input.pageIndex}-vfig-${first + i}`
	}));
	const labels = ordered.filter(b => b.figureLabel).length;
	return { scope: own.map(r => r.sid), blocks: ordered, note: `${taken.length} blocks → ${labels} labels, ${ordered.length - labels} kept` };
}

/**
 * One proposal per stretch of taken blocks that are next to each other in
 * reading order: the gate places each replacement where its stretch stood,
 * and a figure's labels are often interleaved with tick values the rules
 * already keep in the original (2699 p10), which no proposal may take.
 */
export function vectorFigureProposals(input: RefineInput): RefineProposal[] | null {
	const zones = figureZones(input.segments ?? [], input.pageWidth);
	if (!zones.length) return null;
	const body = pageBodySize(input) || 9;
	const margin = Math.max(6, body * 1.8);
	const taken = new Set<string>();
	for (const z of zones) for (const b of blocksInFigure(input, z.rect, margin)) taken.add(b.id);
	// One stray label is not a figure read wrong; a table cell or two near a logo is not either.
	if (taken.size < 2) return null;
	const stretches: SourceBlock[][] = [];
	let open: SourceBlock[] | null = null;
	for (const b of input.blocks) {
		if (taken.has(b.id)) (open ??= stretches[stretches.push([]) - 1]!).push(b);
		else open = null;
	}
	let first = 0;
	const proposals = stretches.map(s => {
		const p = proposalFor(input, s, first);
		first += p.blocks.length;
		return p;
	});
	proposals[0]!.note = `${zones.length} figure${zones.length === 1 ? '' : 's'} (${zones.map(z => z.evidence).join(', ')}), ${proposals.length} stretch${
		proposals.length === 1 ? '' : 'es'
	}: ${proposals[0]!.note}`;
	return proposals;
}

export const vectorFigureRefiner: Refiner = {
	id: 'vector-figures',
	version: 1,
	applies: input => (input.segments?.length ?? 0) >= 6,
	refine: vectorFigureProposals
};
