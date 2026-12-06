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
import type { RefineDiagnostic, RefineInput, RefineMode, Refiner } from './types';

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
		const replaced = proposal ? replacedBlocks(current, proposal) : [];
		const counts = { scope: proposal?.scope.length ?? 0, replaced: replaced.length, proposed: proposal?.blocks.length ?? 0 };
		if (!proposal || same(replaced, proposal.blocks)) {
			diagnostics.push({
				...base,
				outcome: 'no-change',
				violations: [],
				...counts,
				ms: now() - started,
				...(proposal?.note ? { note: proposal.note } : {})
			});
			continue;
		}
		const violations = checkProposal(current, proposal);
		const apply = !violations.length && mode === 'on' && enabled;
		diagnostics.push({
			...base,
			outcome: violations.length ? 'rejected' : apply ? 'applied' : 'shadow-passed',
			violations,
			...counts,
			ms: now() - started,
			...(proposal.note ? { note: proposal.note } : {})
		});
		if (apply) current = { ...current, blocks: applyProposal(current, proposal) };
	}
	return { blocks: [...current.blocks], diagnostics };
}
