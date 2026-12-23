/**
 * TRACE 6.0 (A2) · confidence intervals by document. Pages of one paper are
 * not independent (one layout, one publisher), so the resampling unit is the
 * document: draw documents with replacement, pool their pages, score again.
 * Seeded, so a report reproduces exactly.
 */
import { summarize, type LinkScore, type PageScore, type Summary } from './score';

export interface DocScore {
	doc: string;
	pages: PageScore[];
	links: LinkScore;
}

/** mulberry32: a small seeded generator, the same numbers on every platform. */
export function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function pool(docs: readonly DocScore[]): Summary {
	const links = docs.reduce<LinkScore>(
		(l, d) => ({
			tp: l.tp + d.links.tp,
			fp: l.fp + d.links.fp,
			fn: l.fn + d.links.fn,
			merged: (l.merged ?? 0) + (d.links.merged ?? 0),
			unjudged: (l.unjudged ?? 0) + (d.links.unjudged ?? 0)
		}),
		{ tp: 0, fp: 0, fn: 0, merged: 0, unjudged: 0 }
	);
	return summarize(docs.flatMap(d => d.pages), links);
}

export type Metric = keyof Summary;

/**
 * 95% interval of each metric, or of the paired difference A − B when `b`
 * (the same documents scored another way) is given.
 */
export function bootstrap(
	a: readonly DocScore[],
	metrics: readonly Metric[],
	options: { b?: readonly DocScore[]; draws?: number; seed?: number } = {}
): Record<string, [number, number]> {
	const draws = options.draws ?? 2000, rand = seeded(options.seed ?? 60);
	const byDoc = options.b ? new Map(options.b.map(d => [d.doc, d])) : undefined;
	const samples: Record<string, number[]> = Object.fromEntries(metrics.map(m => [m, []]));
	for (let k = 0; k < draws; k++) {
		const pick = Array.from({ length: a.length }, () => a[Math.floor(rand() * a.length)]!);
		const sa = pool(pick);
		const sb = byDoc ? pool(pick.map(d => byDoc.get(d.doc)!)) : undefined;
		for (const m of metrics) samples[m]!.push((sa[m] as number) - (sb ? (sb[m] as number) : 0));
	}
	const out: Record<string, [number, number]> = {};
	for (const m of metrics) {
		const v = samples[m]!.sort((x, y) => x - y);
		out[m] = [v[Math.floor(0.025 * (v.length - 1))]!, v[Math.ceil(0.975 * (v.length - 1))]!];
	}
	return out;
}
