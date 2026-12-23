/**
 * TRACE P3 (C2) · refiner sets and the runner. Off by default. In shadow
 * mode every applicable refiner runs and its proposal is gated, but only a
 * diagnostic is kept: the blocks returned are the rules' blocks, unchanged.
 * In "on" mode an enabled refiner whose proposal passes the gate replaces the
 * blocks it scoped; a disabled one stays shadow-only (gate check 7).
 *
 * TRACE 6.0 (B2, external review 1.4): a refiner set is a frozen value each
 * caller holds (a reader, the corpus tool, the evaluator) and passes in with
 * the page. There is no module-level registry: two readers, or an evaluation
 * scoring two configurations, cannot change each other's refiners.
 */
import type { SourceBlock } from '../../types/models';
import { applyProposal, checkProposal, replacedBlocks } from './gate';
import type { RefineDiagnostic, RefineInput, RefineMode, RefineOutcome, RefineProposal, Refiner } from './types';

export interface RefinerEntry {
	readonly refiner: Refiner;
	readonly enabled: boolean;
}
export interface RefinerSet {
	readonly entries: readonly RefinerEntry[];
}

export const NO_REFINERS: RefinerSet = Object.freeze({ entries: Object.freeze([]) as readonly RefinerEntry[] });

/**
 * A set of refiners, run in the order given. A later entry with the same id
 * replaces the earlier one in its place (as registering twice used to).
 */
export function makeRefinerSet(entries: readonly { refiner: Refiner; enabled?: boolean }[]): RefinerSet {
	const out: RefinerEntry[] = [];
	for (const { refiner, enabled } of entries) {
		if (!Number.isInteger(refiner.version) || refiner.version < 1) throw new Error(`refiner ${refiner.id}: version must be a positive integer`);
		const entry = Object.freeze({ refiner, enabled: !!enabled });
		const at = out.findIndex(e => e.refiner.id === refiner.id);
		if (at >= 0) out[at] = entry;
		else out.push(entry);
	}
	return Object.freeze({ entries: Object.freeze(out) });
}

/** Ids and versions of the enabled refiners: part of the structure cache version (C5). */
export function refinerSignature(set: RefinerSet): string {
	return set.entries.filter(e => e.enabled).map(e => `${e.refiner.id}@${e.refiner.version}`).sort().join(',');
}

// The plugin's sandbox has no `performance` (Zotero 10): runRefiners threw on
// every page there and the whole page fell back. Same guard as strictPageReplacement.
const now = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();

const same = (a: readonly SourceBlock[], b: readonly SourceBlock[]): boolean =>
	a.length === b.length &&
	a.every((x, i) => x.sourceText === b[i]!.sourceText && JSON.stringify(x.sourceSpanIds) === JSON.stringify(b[i]!.sourceSpanIds) && x.type === b[i]!.type);

export function runRefiners(input: RefineInput, mode: RefineMode, set: RefinerSet): { blocks: SourceBlock[]; diagnostics: RefineDiagnostic[] } {
	const diagnostics: RefineDiagnostic[] = [];
	let current: RefineInput = input;
	if (mode === 'off') return { blocks: [...input.blocks], diagnostics };
	for (const { refiner, enabled } of set.entries) {
		const started = now();
		const base = { refiner: refiner.id, version: refiner.version, pageIndex: input.pageIndex };
		let applies = false;
		try {
			applies = refiner.applies(current);
		}
		catch (e) {
			diagnostics.push({
				...base,
				outcome: 'rejected',
				violations: [`error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)],
				scope: 0,
				replaced: 0,
				proposed: 0,
				ms: now() - started
			});
			continue;
		}
		if (!applies) {
			diagnostics.push({ ...base, outcome: 'not-applicable', violations: [], scope: 0, replaced: 0, proposed: 0, ms: now() - started });
			continue;
		}
		let proposal: ReturnType<Refiner['refine']>;
		try {
			proposal = refiner.refine(current);
		}
		catch (e) {
			// A refiner that fails leaves the rules' blocks as they are.
			diagnostics.push({
				...base,
				outcome: 'rejected',
				violations: [`error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)],
				scope: 0,
				replaced: 0,
				proposed: 0,
				ms: now() - started
			});
			continue;
		}
		const proposals = (proposal === null || proposal === undefined ? [] : Array.isArray(proposal) ? proposal : [proposal]) as RefineProposal[];
		const counts = { scope: 0, replaced: 0, proposed: 0 };
		const violations: string[] = [], notes: string[] = [];
		let passed = 0, applied = 0;
		// Each proposal goes through the whole gate on its own; one refused leaves the others as they are.
		for (const [k, p] of proposals.entries()) {
			const replaced = replacedBlocks(current, p);
			if (p.note) notes.push(p.note);
			if (same(replaced, p.blocks)) continue;
			counts.scope += p.scope.length;
			counts.replaced += replaced.length;
			counts.proposed += p.blocks.length;
			const v = checkProposal(current, p);
			if (v.length) {
				violations.push(...(proposals.length > 1 ? v.map(x => `#${k + 1} ${x}`) : v));
				continue;
			}
			passed++;
			if (mode === 'on' && enabled) {
				current = { ...current, blocks: applyProposal(current, p) };
				applied++;
			}
		}
		const outcome: RefineOutcome = applied ? 'applied' : passed ? 'shadow-passed' : violations.length ? 'rejected' : 'no-change';
		diagnostics.push({ ...base, outcome, violations, ...counts, ms: now() - started, ...(notes.length ? { note: notes.join('; ') } : {}) });
	}
	return { blocks: [...current.blocks], diagnostics };
}
