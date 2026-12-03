/**
 * TRACE P3 (C2) · the refiner registry and runner. Off by default. In shadow
 * mode every applicable refiner runs and its proposal is gated, but only a
 * diagnostic is kept: the blocks returned are the rules' blocks, unchanged.
 * In "on" mode an enabled refiner whose proposal passes the gate replaces the
 * blocks it scoped; a disabled one stays shadow-only (gate check 7).
 */
import type { SourceBlock } from '../../types/models';
import { applyProposal, checkProposal, replacedBlocks } from './gate';
import type { RefineDiagnostic, RefineInput, RefineMode, Refiner } from './types';

interface Entry {
	refiner: Refiner;
	enabled: boolean;
}
const registry: Entry[] = [];

export function registerRefiner(refiner: Refiner, options: { enabled?: boolean } = {}): void {
	if (!Number.isInteger(refiner.version) || refiner.version < 1) throw new Error(`refiner ${refiner.id}: version must be a positive integer`);
	const at = registry.findIndex(e => e.refiner.id === refiner.id);
	const entry = { refiner, enabled: !!options.enabled };
	if (at >= 0) registry[at] = entry;
	else registry.push(entry);
}

export function clearRefiners(): void {
	registry.length = 0;
}

/** Ids and versions of the enabled refiners: part of the structure cache version (C5). */
export function enabledRefinerSignature(): string {
	return registry.filter(e => e.enabled).map(e => `${e.refiner.id}@${e.refiner.version}`).sort().join(',');
}

// The plugin's sandbox has no `performance` (Zotero 10): runRefiners threw on
// every page there and the whole page fell back. Same guard as strictPageReplacement.
const now = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();

const same = (a: readonly SourceBlock[], b: readonly SourceBlock[]): boolean =>
	a.length === b.length &&
	a.every((x, i) => x.sourceText === b[i]!.sourceText && JSON.stringify(x.sourceSpanIds) === JSON.stringify(b[i]!.sourceSpanIds) && x.type === b[i]!.type);

export function runRefiners(input: RefineInput, mode: RefineMode): { blocks: SourceBlock[]; diagnostics: RefineDiagnostic[] } {
	const diagnostics: RefineDiagnostic[] = [];
	let current: RefineInput = input;
	if (mode === 'off') return { blocks: [...input.blocks], diagnostics };
	for (const { refiner, enabled } of registry) {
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
