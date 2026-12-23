/**
 * TRACE 6.0 (A3, external review 3.5–3.7) · data governance for the evaluation.
 *
 * - A rule change has to be supported by several papers, not tuned to one:
 *   the corpus diff and the paired evaluation say on how many documents it
 *   acts (SPEC.md §8: at least 3, or the PR states why fewer is right).
 * - Scores broken down by a manifest tag (publisher, columns, …). On the
 *   validation set a group of fewer than 3 documents would show one paper's
 *   score, so small groups are pooled and a pool still under 3 is withheld.
 */
import { pool, type DocScore, type Metric } from './bootstrap';
import type { Summary } from './score';

export const MIN_SUPPORT_DOCS = 3;

export interface Support {
	docs: number;
	pages: number;
	ok: boolean;
	line: string;
}

/** How many documents a change touches (changed pages per document). */
export function docSupport(changedPages: ReadonlyMap<string, number>): Support {
	const touched = [...changedPages].filter(([, n]) => n > 0);
	const docs = touched.length, pages = touched.reduce((s, [, n]) => s + n, 0);
	const ok = docs === 0 || docs >= MIN_SUPPORT_DOCS;
	const line = docs === 0
		? 'document support: no change'
		: `document support: ${pages} pages in ${docs} document${docs === 1 ? '' : 's'}${
			ok ? '' : ` — under ${MIN_SUPPORT_DOCS}: a rule change needs ${MIN_SUPPORT_DOCS} papers or a stated reason (SPEC.md §8)`
		}`;
	return { docs, pages, ok, line };
}

/** Per metric: on how many documents A is better, worse or the same as B. */
export function directionByDocument(
	a: readonly DocScore[],
	b: readonly DocScore[],
	metric: Metric,
	lowerIsBetter = false,
	eps = 1e-9
): { better: number; worse: number; same: number } {
	const other = new Map(b.map(d => [d.doc, d]));
	let better = 0, worse = 0, same = 0;
	for (const d of a) {
		const o = other.get(d.doc);
		if (!o) continue;
		const delta = (pool([d])[metric] as number) - (pool([o])[metric] as number);
		const signed = lowerIsBetter ? -delta : delta;
		if (signed > eps) better++;
		else if (signed < -eps) worse++;
		else same++;
	}
	return { better, worse, same };
}

export interface Group {
	label: string;
	docs: number;
	pages: number;
	summary: Summary;
}

/**
 * Scores grouped by a document tag. `withheldBelow` > 1 (the validation set):
 * groups with fewer documents are pooled into one "other" group, and that
 * pool is withheld too if it is still under the limit.
 */
export function groupByTag(perDoc: readonly DocScore[], tagOf: (doc: string) => string | undefined, withheldBelow = 1): { groups: Group[]; withheld: number } {
	const by = new Map<string, DocScore[]>();
	for (const d of perDoc) {
		const t = tagOf(d.doc) ?? '(untagged)';
		by.set(t, [...(by.get(t) ?? []), d]);
	}
	const big: [string, DocScore[]][] = [], small: DocScore[] = [];
	const smallLabels: string[] = [];
	for (const [t, docs] of [...by].sort((x, y) => y[1].length - x[1].length || (x[0] < y[0] ? -1 : 1))) {
		if (docs.length >= withheldBelow) big.push([t, docs]);
		else {
			small.push(...docs);
			smallLabels.push(t);
		}
	}
	let withheld = 0;
	if (small.length) {
		if (small.length >= withheldBelow) big.push([`other (${smallLabels.sort().join(', ')})`, small]);
		else withheld = small.length;
	}
	return {
		groups: big.map(([label, docs]) => ({ label, docs: docs.length, pages: docs.reduce((s, d) => s + d.pages.length, 0), summary: pool(docs) })),
		withheld
	};
}

/** Document tags from a sample manifest (docs/eval/sample-v1.json), every set. */
export function manifestTags(manifest: unknown, tag: string): Map<string, string> {
	const out = new Map<string, string>();
	if (!manifest || typeof manifest !== 'object') return out;
	for (const value of Object.values(manifest as Record<string, unknown>)) {
		if (!Array.isArray(value)) continue;
		for (const e of value as { doc?: unknown; tags?: Record<string, unknown> }[]) {
			const v = e?.tags?.[tag];
			if (typeof e?.doc === 'string' && v !== undefined) out.set(e.doc, String(v));
		}
	}
	return out;
}
