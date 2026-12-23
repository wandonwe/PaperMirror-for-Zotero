/**
 * TRACE P1.2 · scores one structured page against its gold page (SPEC.md §4).
 *
 * Everything is counted by text run index, weighted by the run's visible
 * character count, so a page score never needs the paper's text — only the
 * lengths. Counts are returned raw so pages can be summed (micro averages).
 */
import type { SourceBlock } from '../types/models';
import { GOLD_TYPES, type GoldPage, type GoldType } from './gold';

type Rect = [number, number, number, number];
interface Run {
	text: string;
}

export interface PageScore {
	doc: string;
	page: number;
	blocks: { gold: number; pred: number; matched: number; exact: number };
	boundary: { tp: number; fp: number; fn: number };
	/** gold type → predicted type → matched blocks. */
	types: Record<string, Record<string, number>>;
	order: { concordant: number; discordant: number };
	translate: { agree: number; total: number };
	tables: { gold: number; pred: number; matched: number; iouSum: number };
	ownership: { chars: number; correct: number };
	conservation: { contentChars: number; lostChars: number; noiseChars: number };
	/** gold block id → predicted block id, for document-level link scoring. */
	matches: Record<string, string>;
	/**
	 * TRACE 6.0 (A2), added beside the original counts (external review 3.1–3.5).
	 * charBlocks: block matching weighted by visible characters (gold / predicted
	 * weight, and the weight of the matched gold / predicted blocks).
	 * boundaryKept: boundaries between runs the plugin kept — a dropped run is
	 * lost text (lostChars), not a correct cut.
	 * proseOrder / tableOrder: Kendall pairs among matched non-table blocks and
	 * among matched table cells, apart: a table of 120 cells has 7140 pairs, a
	 * page of six paragraphs 15, so pooled together the cells decide τ.
	 * typesAll: gold type → predicted type over ALL gold blocks ('(missed)' when
	 * unmatched); predOnly: predicted type of unmatched predicted blocks.
	 * contamination: characters a predicted block holds from another zone
	 * (body, table, caption, figure label, formula) than most of its text.
	 */
	charBlocks: { gold: number; pred: number; matchedGold: number; matchedPred: number };
	boundaryKept: { tp: number; fp: number; fn: number };
	proseOrder: { concordant: number; discordant: number };
	tableOrder: { concordant: number; discordant: number };
	typesAll: Record<string, Record<string, number>>;
	predOnly: Record<string, number>;
	contamination: { chars: number; mixed: number };
}

/** The zone a gold block belongs to, for contamination (body text, a table, a caption, a figure, a formula). */
export function goldZone(type: string): string {
	return type === 'table' ? 'table' : type === 'caption' ? 'caption' : type === 'figure-label' ? 'figure' : type === 'formula' ? 'formula' : 'body';
}

/** Visible characters of a run; whitespace-only runs weigh nothing. */
export function runWeight(run: Run | undefined): number {
	return run ? run.text.replace(/\s+/g, '').length : 0;
}

/** The gold vocabulary for a pipeline block. */
export function predictedType(b: SourceBlock): GoldType {
	if (b.preserveReason === 'display-formula') return 'formula';
	if (b.isReference) return 'reference';
	if (b.figureLabel) return 'figure-label';
	if (b.tableId !== undefined || b.tableRow !== undefined || b.tableCol !== undefined || b.sourceRegion?.kind === 'table-cell') return 'table';
	if (b.type === 'table') return 'caption';
	if (b.type === 'unknown') return 'other';
	return b.type;
}

function union(rects: readonly Rect[]): Rect | undefined {
	if (!rects.length) return undefined;
	return rects.reduce<Rect>((a, r) => [Math.min(a[0], r[0]), Math.min(a[1], r[1]), Math.max(a[2], r[2]), Math.max(a[3], r[3])], [...rects[0]!] as Rect);
}

export function rectIoU(a: Rect, b: Rect): number {
	const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
	const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
	if (w <= 0 || h <= 0) return 0;
	const inter = w * h;
	return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter);
}

/** Block match threshold on character-weighted IoU (SPEC.md §4.1). */
export const MATCH_IOU = 0.5;

/**
 * The units the translator works in: a coalesced region is sent as one block
 * but keeps its source paragraphs apart ("\n\n" in the text, one line group
 * each in `regionParagraphs`, laid out separately). Each such paragraph is a
 * unit here, so a region holding three correctly separated paragraphs is not
 * scored as one merged block. Blocks without per-paragraph run ids stay whole.
 */
export function paragraphUnits(pred: readonly SourceBlock[]): SourceBlock[] {
	return pred.flatMap(b => {
		const groups = b.regionParagraphs;
		if (!groups || groups.length < 2 || !groups.every(g => g.sourceSpanIds?.length)) return [b];
		return groups.map((g, k) => ({
			...b,
			id: `${b.id}#${k}`,
			sourceSpanIds: [...g.sourceSpanIds!],
			lineRectsPdf: g.lineRectsPdf,
			regionParagraphs: undefined
		}));
	});
}

export function scorePage(gold: GoldPage, runs: readonly Run[], blocks: readonly SourceBlock[]): PageScore {
	const pred = paragraphUnits(blocks);
	const w = (sid: number) => runWeight(runs[sid]);
	const ignored = new Set(gold.ignore.flatMap(e => e.spans));
	const goldOf = new Map<number, number>();
	gold.blocks.forEach((b, gi) => b.spans.forEach(s => goldOf.set(s, gi)));

	// Predicted blocks, restricted to the runs that count.
	const predContent = pred.map(b => (b.sourceSpanIds ?? []).filter(s => !ignored.has(s) && w(s) > 0));
	const predIdx = predContent.flatMap((spans, pi) => (spans.length ? [pi] : []));
	const predOf = new Map<number, number>();
	for (const pi of predIdx) for (const s of predContent[pi]!) if (!predOf.has(s)) predOf.set(s, pi);

	const goldWeight = gold.blocks.map(b => b.spans.reduce((n, s) => n + w(s), 0));
	const predWeight = predContent.map(spans => spans.reduce((n, s) => n + w(s), 0));

	// Character-weighted IoU for every overlapping (gold, pred) pair; greedy one-to-one.
	const inter = new Map<string, number>();
	gold.blocks.forEach((b, gi) => {
		for (const s of b.spans) {
			const pi = predOf.get(s);
			if (pi === undefined) continue;
			const k = `${gi}|${pi}`;
			inter.set(k, (inter.get(k) ?? 0) + w(s));
		}
	});
	const pairs = [...inter].map(([k, n]) => {
		const [gi, pi] = k.split('|').map(Number) as [number, number];
		const den = goldWeight[gi]! + predWeight[pi]! - n;
		return { gi, pi, iou: den > 0 ? n / den : (goldWeight[gi] === 0 && predWeight[pi] === 0 ? 1 : 0) };
	}).sort((a, b) => b.iou - a.iou || a.gi - b.gi || a.pi - b.pi);
	const gMatch = new Map<number, number>(), pMatch = new Map<number, number>();
	let exact = 0;
	for (const p of pairs) {
		if (p.iou < MATCH_IOU || gMatch.has(p.gi) || pMatch.has(p.pi)) continue;
		gMatch.set(p.gi, p.pi);
		pMatch.set(p.pi, p.gi);
		if (p.iou >= 0.999) exact++;
	}

	// Boundaries between consecutive content runs in gold reading order.
	const sequence = gold.blocks.flatMap((b, gi) => [...b.spans].filter(s => w(s) > 0).sort((a, c) => a - c).map(s => ({ s, gi })));
	const boundary = { tp: 0, fp: 0, fn: 0 }, boundaryKept = { tp: 0, fp: 0, fn: 0 };
	for (let i = 1; i < sequence.length; i++) {
		const a = sequence[i - 1]!, b = sequence[i]!;
		const goldCut = a.gi !== b.gi;
		const pa = predOf.get(a.s), pb = predOf.get(b.s);
		const predCut = pa === undefined || pb === undefined || pa !== pb;
		if (goldCut && predCut) boundary.tp++;
		else if (predCut) boundary.fp++;
		else if (goldCut) boundary.fn++;
	}
	// Over the runs the plugin kept, consecutive in gold order: a dropped run is lost text, not a cut.
	const kept = sequence.filter(x => predOf.has(x.s));
	for (let i = 1; i < kept.length; i++) {
		const a = kept[i - 1]!, b = kept[i]!;
		const goldCut = a.gi !== b.gi, predCut = predOf.get(a.s) !== predOf.get(b.s);
		if (goldCut && predCut) boundaryKept.tp++;
		else if (predCut) boundaryKept.fp++;
		else if (goldCut) boundaryKept.fn++;
	}

	const types: Record<string, Record<string, number>> = {};
	const translate = { agree: 0, total: 0 };
	for (const [gi, pi] of gMatch) {
		const g = gold.blocks[gi]!, p = pred[pi]!;
		const pt = predictedType(p);
		(types[g.type] ??= {})[pt] = (types[g.type]![pt] ?? 0) + 1;
		translate.total++;
		if ((p.translationMode !== 'preserve') === g.translate) translate.agree++;
	}

	// Kendall: matched blocks, gold position vs predicted position.
	const matched = [...gMatch].sort((a, b) => a[0] - b[0]);
	const order = { concordant: 0, discordant: 0 };
	for (let i = 0; i < matched.length; i++) {
		for (let j = i + 1; j < matched.length; j++) {
			if (matched[i]![1] < matched[j]![1]) order.concordant++;
			else order.discordant++;
		}
	}
	const kendall = (pairs: [number, number][]) => {
		const o = { concordant: 0, discordant: 0 };
		for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) pairs[i]![1] < pairs[j]![1] ? o.concordant++ : o.discordant++;
		return o;
	};
	const proseOrder = kendall(matched.filter(([gi]) => gold.blocks[gi]!.type !== 'table'));
	const tableOrder = kendall(matched.filter(([gi]) => gold.blocks[gi]!.type === 'table'));

	const typesAll: Record<string, Record<string, number>> = {};
	gold.blocks.forEach((g, gi) => {
		const pi = gMatch.get(gi);
		const pt = pi === undefined ? '(missed)' : predictedType(pred[pi]!);
		(typesAll[g.type] ??= {})[pt] = (typesAll[g.type]![pt] ?? 0) + 1;
	});
	const predOnly: Record<string, number> = {};
	for (const pi of predIdx) if (!pMatch.has(pi)) predOnly[predictedType(pred[pi]!)] = (predOnly[predictedType(pred[pi]!)] ?? 0) + 1;

	const charBlocks = {
		gold: goldWeight.reduce((a, b) => a + b, 0),
		pred: predIdx.reduce((n, pi) => n + predWeight[pi]!, 0),
		matchedGold: [...gMatch.keys()].reduce((n, gi) => n + goldWeight[gi]!, 0),
		matchedPred: [...gMatch.values()].reduce((n, pi) => n + predWeight[pi]!, 0)
	};

	const contamination = { chars: 0, mixed: 0 };
	for (const pi of predIdx) {
		const byZone = new Map<string, number>();
		for (const s of predContent[pi]!) {
			const gi = goldOf.get(s);
			if (gi === undefined) continue;
			const z = goldZone(gold.blocks[gi]!.type);
			byZone.set(z, (byZone.get(z) ?? 0) + w(s));
		}
		const total = [...byZone.values()].reduce((a, b) => a + b, 0);
		contamination.chars += total;
		contamination.mixed += total - Math.max(0, ...byZone.values());
	}

	// Tables: gold table regions against predicted tables (cells grouped by table id).
	const predTables = new Map<string, Rect[]>();
	for (const p of pred) {
		if (p.tableId === undefined) continue;
		const key = String(p.tableId);
		predTables.set(key, [...(predTables.get(key) ?? []), ...((p.lineRectsPdf ?? []) as Rect[])]);
	}
	const predBoxes = [...predTables.values()].map(union).filter((r): r is Rect => !!r);
	const goldTables = gold.regions.filter(r => r.kind === 'table');
	const tables = { gold: goldTables.length, pred: predBoxes.length, matched: 0, iouSum: 0 };
	const used = new Set<number>();
	for (const t of goldTables) {
		let best = 0, bestI = -1;
		predBoxes.forEach((r, i) => {
			if (used.has(i)) return;
			const v = rectIoU(t.bbox, r);
			if (v > best) [best, bestI] = [v, i];
		});
		tables.iouSum += best;
		if (best >= MATCH_IOU) {
			tables.matched++;
			used.add(bestI);
		}
	}

	const ownership = { chars: 0, correct: 0 };
	const conservation = { contentChars: 0, lostChars: 0, noiseChars: 0 };
	gold.blocks.forEach((b, gi) => {
		for (const s of b.spans) {
			const n = w(s);
			ownership.chars += n;
			conservation.contentChars += n;
			const pi = predOf.get(s);
			if (pi === undefined) conservation.lostChars += n;
			else if (gMatch.get(gi) === pi) ownership.correct += n;
		}
	});
	pred.forEach(p => {
		if (p.translationMode === 'preserve') return;
		for (const s of p.sourceSpanIds ?? []) if (ignored.has(s)) conservation.noiseChars += w(s);
	});

	const matches: Record<string, string> = {};
	for (const [gi, pi] of gMatch) matches[gold.blocks[gi]!.id] = pred[pi]!.id;
	return {
		doc: gold.doc,
		page: gold.page,
		blocks: { gold: gold.blocks.length, pred: predIdx.length, matched: gMatch.size, exact },
		boundary,
		types,
		order,
		translate,
		tables,
		ownership,
		conservation,
		matches,
		charBlocks,
		boundaryKept,
		proseOrder,
		tableOrder,
		typesAll,
		predOnly,
		contamination
	};
}

/** Gold continuation links of a document, as [earlier, later] qualified ids ("p3:b2"). */
export function goldLinks(pages: readonly GoldPage[]): [string, string][] {
	const out: [string, string][] = [];
	for (const g of pages) {
		for (const b of g.blocks) {
			if (!b.continues) continue;
			const m = /^(?:p(\d+):)?(\S+)$/.exec(b.continues)!;
			out.push([`p${m[1] ?? g.page}:${m[2]}`, `p${g.page}:${b.id}`]);
		}
	}
	return out;
}

/**
 * TRACE 6.0 (A3) · the pages with links to pages outside the set removed. A
 * test–retest re-annotates a sample, so a link from an earlier page that is not
 * in it cannot be judged on either side; left in, it was a miss for the first
 * annotation and "not judged" for the second, and identical annotations disagreed.
 */
export function linksWithin(pages: readonly GoldPage[]): GoldPage[] {
	const have = new Set(pages.map(g => g.page));
	return pages.map(g => ({
		...g,
		blocks: g.blocks.map(b => {
			const m = /^p(\d+):/.exec(b.continues ?? '');
			if (!m || have.has(Number(m[1]))) return b;
			const { continues: _, ...rest } = b;
			return rest;
		})
	}));
}

/**
 * 5.7 · a reader's verdict on a disputed seam, kept beside the gold pages
 * (`link-review.json`), which are not changed. The annotation started from the
 * links of the rules of its day, so a link those rules missed is often missing
 * from the gold too: 8 of the 10 "false" links of the 5.7 rules on the
 * development set read as one sentence. `linked: null` is "cannot tell": the
 * seam counts neither way.
 */
export interface LinkVerdict {
	doc: string;
	from: string;
	to: string;
	linked: boolean | null;
}

export interface LinkScore {
	tp: number;
	fp: number;
	fn: number;
	/** TRACE 6.0 (A2): gold links counted as held only because both ends sit in one predicted block. */
	merged?: number;
	/** Predicted links with an end outside the annotated pages: not judged (sampled pages are not contiguous). */
	unjudged?: number;
	/** 5.7: each miss and false link, for `--links` on the development set. */
	details?: LinkError[];
}

export interface LinkError {
	kind: 'missed' | 'false';
	/** Predicted block ids at the two sides of the seam (undefined: the run is in no block). */
	from: string | undefined;
	to: string | undefined;
	goldFrom: string;
	goldTo: string;
}

/**
 * Continuation links of one document, judged at the seam: a gold link A → B
 * holds when the run that ends A and the run that starts B are, in the
 * prediction, in the same block (the sentence was never cut) or in two blocks
 * the translator links. Block boundaries elsewhere do not matter here — a
 * predicted column block that holds several gold paragraphs still carries the
 * sentence across. A predicted link is a false one when the gold blocks at its
 * seam are different and not linked; seams outside annotated content are not
 * judged. `pred` holds the predicted blocks of the annotated pages, by page number.
 */
export function scoreLinks(
	gold: readonly GoldPage[],
	pred: ReadonlyMap<number, readonly SourceBlock[]>,
	predicted: readonly [string, string][],
	verdicts: readonly LinkVerdict[] = []
): LinkScore {
	const goldOwner = new Map<string, string>();
	// Reading-order rank of every annotated run: page, block position, run index.
	const rank = new Map<string, number>();
	for (const g of gold) {
		g.blocks.forEach((b, i) => {
			for (const s of b.spans) {
				goldOwner.set(`${g.page}:${s}`, `p${g.page}:${b.id}`);
				rank.set(`${g.page}:${s}`, (g.page * 10000 + i) * 100000 + s);
			}
		});
	}
	const byRank = (page: number, spans: readonly number[], last: boolean): number | undefined => {
		let best: number | undefined, bestRank = last ? -Infinity : Infinity;
		for (const s of spans) {
			const r = rank.get(`${page}:${s}`);
			if (r !== undefined && (last ? r > bestRank : r < bestRank)) [best, bestRank] = [s, r];
		}
		return best;
	};
	const predOwner = new Map<string, string>();
	const predBlock = new Map<string, { page: number; spans: readonly number[] }>();
	for (const [page, blocks] of pred) {
		for (const b of blocks) {
			const spans = b.sourceSpanIds ?? [];
			predBlock.set(b.id, { page, spans });
			for (const s of spans) if (!predOwner.has(`${page}:${s}`)) predOwner.set(`${page}:${s}`, b.id);
		}
	}
	const predSet = new Set(predicted.map(([a, b]) => `${a}>${b}`));
	const goldSet = new Set(goldLinks(gold).map(([a, b]) => `${a}>${b}`));
	const open = new Set<string>();
	for (const v of verdicts) {
		const key = `${v.from}>${v.to}`;
		if (v.linked) goldSet.add(key);
		else goldSet.delete(key);
		if (v.linked === null) open.add(key);
	}
	const goldBlock = (q: string) => {
		const m = /^p(\d+):(.+)$/.exec(q)!;
		const page = Number(m[1]);
		return { page, block: gold.find(g => g.page === page)?.blocks.find(b => b.id === m[2]) };
	};
	let tp = 0, fn = 0, merged = 0;
	const details: LinkError[] = [];
	for (const key of goldSet) {
		const [a, b] = key.split('>') as [string, string];
		const A = goldBlock(a), B = goldBlock(b);
		if (!A.block || !B.block) {
			fn++;
			continue;
		}
		const oa = predOwner.get(`${A.page}:${byRank(A.page, A.block.spans, true)}`);
		const ob = predOwner.get(`${B.page}:${byRank(B.page, B.block.spans, false)}`);
		if (oa && ob && (oa === ob || predSet.has(`${oa}>${ob}`))) {
			tp++;
			if (oa === ob) merged++;
		} else {
			fn++;
			details.push({ kind: 'missed', from: oa, to: ob, goldFrom: a, goldTo: b });
		}
	}
	let fp = 0, unjudged = 0;
	for (const key of predSet) {
		const [p, q] = key.split('>') as [string, string];
		const P = predBlock.get(p), Q = predBlock.get(q);
		if (!P || !Q) {
			if (P || Q) unjudged++;
			continue;
		}
		const tail = byRank(P.page, P.spans, true), head = byRank(Q.page, Q.spans, false);
		if (tail === undefined || head === undefined) continue;
		const A = goldOwner.get(`${P.page}:${tail}`)!, B = goldOwner.get(`${Q.page}:${head}`)!;
		if (A !== B && !goldSet.has(`${A}>${B}`) && !open.has(`${A}>${B}`)) {
			fp++;
			details.push({ kind: 'false', from: p, to: q, goldFrom: A, goldTo: B });
		}
	}
	return { tp, fp, fn, merged, unjudged, details };
}

const f1 = (tp: number, fp: number, fn: number) => (2 * tp + fp + fn ? (2 * tp) / (2 * tp + fp + fn) : 1);

export interface Summary {
	pages: number;
	blockF1: number;
	exactBlockRate: number;
	boundaryF1: number;
	typeMacroF1: number;
	kendallTau: number;
	translateAccuracy: number;
	linkF1: number;
	tableRecall: number;
	tableMeanIoU: number;
	ownership: number;
	lostCharRate: number;
	noiseChars: number;
	// TRACE 6.0 (A2): added beside the original metrics.
	/** Block F1 with blocks weighted by their visible characters. */
	blockF1Chars: number;
	/** Boundary F1 over runs the plugin kept (dropped runs count only as lost). */
	boundaryKeptF1: number;
	/** Reading order among matched non-table blocks: τ per page, averaged over the pages that have a pair. */
	proseTau: number;
	/** Reading order among matched table cells, pooled. */
	tableTau: number;
	/** Type macro-F1 over every gold type present, unmatched gold blocks as misses and unmatched predicted blocks as false. */
	typeMacroF1All: number;
	tablePrecision: number;
	tableF1: number;
	/** Share of matched content characters a predicted block holds from another zone than most of its text. */
	contaminationRate: number;
	/** Gold links held only because both ends sit in one predicted block; predicted links not judged. */
	linkMerged: number;
	linkUnjudged: number;
}

export function summarize(scores: readonly PageScore[], links: LinkScore = { tp: 0, fp: 0, fn: 0 }): Summary {
	const sum = <T>(pick: (s: PageScore) => number) => scores.reduce((n, s) => n + pick(s), 0);
	const gold = sum(s => s.blocks.gold), pred = sum(s => s.blocks.pred), matched = sum(s => s.blocks.matched);
	const conc = sum(s => s.order.concordant), disc = sum(s => s.order.discordant);
	const confusion: Record<string, Record<string, number>> = {};
	for (const s of scores) {
		for (const [g, row] of Object.entries(s.types)) for (const [p, n] of Object.entries(row)) (confusion[g] ??= {})[p] = (confusion[g]![p] ?? 0) + n;
	}
	const present = GOLD_TYPES.filter(t => confusion[t] || Object.values(confusion).some(r => r[t]));
	const typeF1s = present.map(t => {
		const tp = confusion[t]?.[t] ?? 0;
		const fn = Object.entries(confusion[t] ?? {}).reduce((n, [p, c]) => n + (p === t ? 0 : c), 0);
		const fp = Object.entries(confusion).reduce((n, [g, r]) => n + (g === t ? 0 : r[t] ?? 0), 0);
		return f1(tp, fp, fn);
	});
	const contentChars = sum(s => s.conservation.contentChars);
	const tablesGold = sum(s => s.tables.gold);
	return {
		pages: scores.length,
		blockF1: f1(matched, pred - matched, gold - matched),
		exactBlockRate: gold ? sum(s => s.blocks.exact) / gold : 1,
		boundaryF1: f1(sum(s => s.boundary.tp), sum(s => s.boundary.fp), sum(s => s.boundary.fn)),
		typeMacroF1: typeF1s.length ? typeF1s.reduce((a, b) => a + b, 0) / typeF1s.length : 1,
		kendallTau: conc + disc ? (conc - disc) / (conc + disc) : 1,
		translateAccuracy: sum(s => s.translate.total) ? sum(s => s.translate.agree) / sum(s => s.translate.total) : 1,
		linkF1: f1(links.tp, links.fp, links.fn),
		tableRecall: tablesGold ? sum(s => s.tables.matched) / tablesGold : 1,
		tableMeanIoU: tablesGold ? sum(s => s.tables.iouSum) / tablesGold : 1,
		ownership: sum(s => s.ownership.chars) ? sum(s => s.ownership.correct) / sum(s => s.ownership.chars) : 1,
		lostCharRate: contentChars ? sum(s => s.conservation.lostChars) / contentChars : 0,
		noiseChars: sum(s => s.conservation.noiseChars),
		...extendedSummary(scores, links)
	};
}

function extendedSummary(scores: readonly PageScore[], links: LinkScore) {
	const sum = (pick: (s: PageScore) => number) => scores.reduce((n, s) => n + pick(s), 0);
	const cg = sum(s => s.charBlocks.gold), cp = sum(s => s.charBlocks.pred);
	const recall = cg ? sum(s => s.charBlocks.matchedGold) / cg : 1, precision = cp ? sum(s => s.charBlocks.matchedPred) / cp : 1;
	const tau = (o: { concordant: number; discordant: number }) => (o.concordant - o.discordant) / (o.concordant + o.discordant);
	const prosePages = scores.filter(s => s.proseOrder.concordant + s.proseOrder.discordant > 0);
	const tc = sum(s => s.tableOrder.concordant), td = sum(s => s.tableOrder.discordant);
	const all: Record<string, Record<string, number>> = {}, only: Record<string, number> = {};
	for (const s of scores) {
		for (const [g, row] of Object.entries(s.typesAll)) for (const [p, n] of Object.entries(row)) (all[g] ??= {})[p] = (all[g]![p] ?? 0) + n;
		for (const [p, n] of Object.entries(s.predOnly)) only[p] = (only[p] ?? 0) + n;
	}
	const classes = GOLD_TYPES.filter(t => Object.values(all[t] ?? {}).some(n => n > 0));
	const typeF1s = classes.map(t => {
		const tp = all[t]?.[t] ?? 0;
		const fn = Object.entries(all[t] ?? {}).reduce((n, [p, c]) => n + (p === t ? 0 : c), 0);
		const fp = Object.entries(all).reduce((n, [g, r]) => n + (g === t ? 0 : r[t] ?? 0), 0) + (only[t] ?? 0);
		return f1(tp, fp, fn);
	});
	const tablesGold = sum(s => s.tables.gold), tablesPred = sum(s => s.tables.pred), tablesMatched = sum(s => s.tables.matched);
	const cc = sum(s => s.contamination.chars);
	return {
		blockF1Chars: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
		boundaryKeptF1: f1(sum(s => s.boundaryKept.tp), sum(s => s.boundaryKept.fp), sum(s => s.boundaryKept.fn)),
		proseTau: prosePages.length ? prosePages.reduce((n, s) => n + tau(s.proseOrder), 0) / prosePages.length : 1,
		tableTau: tc + td ? (tc - td) / (tc + td) : 1,
		typeMacroF1All: typeF1s.length ? typeF1s.reduce((a, b) => a + b, 0) / typeF1s.length : 1,
		tablePrecision: tablesPred ? tablesMatched / tablesPred : 1,
		tableF1: f1(tablesMatched, tablesPred - tablesMatched, tablesGold - tablesMatched),
		contaminationRate: cc ? sum(s => s.contamination.mixed) / cc : 0,
		linkMerged: links.merged ?? 0,
		linkUnjudged: links.unjudged ?? 0
	};
}

/**
 * A gold page in the pipeline's block shape, so two annotations of the same
 * page can be scored against each other (test–retest agreement).
 */
export function goldAsBlocks(g: GoldPage, runs: readonly { rect: readonly number[] }[]): SourceBlock[] {
	const tables = new Map(g.regions.filter(r => r.kind === 'table').map(r => [r.id, r]));
	return g.blocks.map((b, i) => {
		const base: SourceBlock = {
			id: `p${g.page}:${b.id}`,
			pageIndex: g.page - 1,
			order: i,
			type: b.type === 'title' || b.type === 'heading' || b.type === 'paragraph' || b.type === 'list' || b.type === 'caption' ? b.type : 'unknown',
			sourceText: '',
			sourceSpanIds: [...b.spans],
			lineRectsPdf: b.region && tables.has(b.region) ? [tables.get(b.region)!.bbox] : b.spans.map(s => [...(runs[s]?.rect ?? [0, 0, 0, 0])] as Rect)
		};
		if (b.type === 'reference') base.isReference = true;
		// TRACE 6.0 (A3): kept, or two identical annotations disagreed on every figure label.
		if (b.type === 'figure-label') base.figureLabel = true;
		if (b.type === 'table') base.tableId = b.region ?? `untabled-${b.id}`;
		if (b.type === 'formula') Object.assign(base, { translationMode: 'preserve', preserveReason: 'display-formula' });
		else if (!b.translate) Object.assign(base, { translationMode: 'preserve', preserveReason: 'gold' });
		return base;
	});
}
