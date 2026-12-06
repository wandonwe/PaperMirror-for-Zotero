/**
 * TRACE P1.3 · a first draft of a gold page from the pipeline's own output.
 * The annotator corrects it; nothing here is assumed to be right.
 */
import type { SourceBlock } from '../types/models';
import type { DropRecord } from '../reader/spanProvenance';
import { GOLD_SCHEMA, extractionFingerprint, visibleRuns, type GoldBlock, type GoldIgnore, type GoldPage, type GoldRegion, type IgnoreReason } from './gold';
import { paragraphUnits, predictedType } from './score';

type Rect = [number, number, number, number];
interface Run {
	text: string;
	rect: readonly number[];
}

const DROP_TO_IGNORE: Record<string, IgnoreReason> = {
	'watermark': 'watermark',
	'rotated-table': 'rotated-table',
	'sideways': 'furniture',
	'inside-image': 'figure-text',
	'boilerplate': 'boilerplate'
};
const PRESERVE_TO_IGNORE: Record<string, IgnoreReason> = { 'running-head': 'furniture', 'watermark': 'watermark', 'sliver': 'furniture' };

/**
 * TRACE 6.0 (A3) · a page with nothing on it but the run count: every run is
 * unassigned, so the annotator builds the blocks without seeing the pipeline's.
 */
export function blankPage(doc: string, page: number, runs: readonly Run[]): GoldPage {
	return {
		schema: GOLD_SCHEMA,
		doc,
		page,
		extraction: { runs: runs.length, fingerprint: extractionFingerprint(runs) },
		status: 'prelabel',
		start: 'blank',
		blocks: [],
		regions: [],
		ignore: []
	};
}

export function prelabelPage(
	doc: string,
	page: number,
	runs: readonly Run[],
	blocks: readonly SourceBlock[],
	drops: readonly DropRecord[] = [],
	/** Predicted continuation links of the document ([earlier, later] block ids). */
	links: readonly [string, string][] = [],
	/** Block id → { page, gold id } for blocks on earlier pages, filled as pages are labelled in order. */
	earlier: Map<string, { page: number; id: string }> = new Map()
): GoldPage {
	const taken = new Set<number>();
	const ignore = new Map<IgnoreReason, number[]>();
	const addIgnore = (reason: IgnoreReason, sids: number[]) => {
		const fresh = sids.filter(s => !taken.has(s));
		fresh.forEach(s => taken.add(s));
		if (fresh.length) ignore.set(reason, [...(ignore.get(reason) ?? []), ...fresh]);
	};

	const regions: GoldRegion[] = [];
	const regionOf = new Map<string, string>();
	const tableRects = new Map<string, Rect[]>();
	for (const b of blocks) {
		if (b.tableId !== undefined) tableRects.set(b.tableId, [...(tableRects.get(b.tableId) ?? []), ...((b.lineRectsPdf ?? []) as Rect[])]);
	}
	for (const [tid, rects] of tableRects) {
		if (!rects.length) continue;
		const id = `t${regions.length + 1}`;
		regionOf.set(tid, id);
		regions.push({
			id,
			kind: 'table',
			bbox: rects.reduce<Rect>((a, r) => [Math.min(a[0], r[0]), Math.min(a[1], r[1]), Math.max(a[2], r[2]), Math.max(a[3], r[3])], [...rects[0]!] as Rect)
				.map(v => Math.round(v * 10) / 10) as Rect
		});
	}

	const gold: GoldBlock[] = [];
	const goldId = new Map<string, string>();
	// A link joins the last paragraph of one block to the first of the next.
	const firstOf = new Map<string, string>(), lastOf = new Map<string, string>();
	// One draft block per source paragraph, the unit the translator keeps apart.
	for (const b of paragraphUnits(blocks)) {
		const sids = (b.sourceSpanIds ?? []).filter(s => !taken.has(s) && runs[s]?.text.trim());
		if (!sids.length) continue;
		const ig = b.sourceRegion?.kind === 'page-furniture'
			? 'furniture'
			: b.translationMode === 'preserve'
			? PRESERVE_TO_IGNORE[b.preserveReason ?? '']
			: undefined;
		if (ig) {
			addIgnore(ig, sids);
			continue;
		}
		sids.forEach(s => taken.add(s));
		const id = `b${gold.length + 1}`;
		goldId.set(b.id, id);
		const base = b.id.replace(/#\d+$/, '');
		if (!firstOf.has(base)) firstOf.set(base, id);
		lastOf.set(base, id);
		gold.push({
			id,
			type: predictedType(b),
			spans: [...sids].sort((x, y) => x - y),
			translate: b.translationMode !== 'preserve',
			...(b.tableId !== undefined && regionOf.has(b.tableId) ? { region: regionOf.get(b.tableId)! } : {})
		});
	}
	for (const [from, to] of links) {
		const target = gold.find(g => g.id === firstOf.get(to));
		if (!target) continue;
		const local = lastOf.get(from);
		const prior = earlier.get(from);
		if (local) target.continues = local;
		else if (prior && prior.page < page) target.continues = `p${prior.page}:${prior.id}`;
	}
	for (const [base, id] of lastOf) earlier.set(base, { page, id });

	const reason = new Map(drops.map(d => [d.sid, d.reason]));
	for (const s of visibleRuns(runs)) {
		if (taken.has(s)) continue;
		addIgnore(DROP_TO_IGNORE[reason.get(s) ?? ''] ?? 'stray', [s]);
	}
	const ignoreList: GoldIgnore[] = [...ignore].map(([r, spans]) => ({ reason: r, spans: spans.sort((x, y) => x - y) }));
	return {
		schema: GOLD_SCHEMA,
		doc,
		page,
		extraction: { runs: runs.length, fingerprint: extractionFingerprint(runs) },
		status: 'prelabel',
		blocks: gold,
		regions,
		ignore: ignoreList
	};
}
