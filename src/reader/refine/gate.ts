/**
 * TRACE P3 (C3) · the safety gate. A proposal is applied only when all seven
 * checks pass; each failure is named so a diagnostic says why it was refused.
 *
 *  1. scope        — the proposal uses only runs of the blocks it replaces, or
 *                    runs no block held; it never reaches into another block.
 *  2. conservation — every run the replaced blocks held is held again, exactly
 *                    once; each block's text is made of its own runs' text.
 *  3. ir           — the page's IR invariants do not get worse.
 *  4. protected    — formula, furniture and watermark blocks are never replaced.
 *  5. order        — the replaced blocks were contiguous in reading order, so
 *                    the replacement goes in one place.
 *  6. boundary     — each proposed block has line rectangles, inside the page
 *                    and inside the area of its own runs.
 *  7. enabled      — only an enabled refiner's proposal is applied; otherwise
 *                    it is shadow-only (the runner handles this one).
 */
import type { SourceBlock } from '../../types/models';
import { validatePageIR } from '../../ir/documentIR';
import type { RefineInput, RefineProposal, Rect } from './types';

const PROTECTED = new Set(['display-formula', 'running-head', 'watermark']);

export function isProtected(b: SourceBlock): boolean {
	return (b.translationMode === 'preserve' && !!b.preserveReason && PROTECTED.has(b.preserveReason)) || b.sourceRegion?.kind === 'page-furniture';
}

/** The blocks a proposal replaces: those holding a run in its scope. */
export function replacedBlocks(input: RefineInput, proposal: RefineProposal): SourceBlock[] {
	const scope = new Set(proposal.scope);
	return input.blocks.filter(b => (b.sourceSpanIds ?? []).some(s => scope.has(s)));
}

/** The page with the proposal applied: replacement where the first replaced block stood. */
export function applyProposal(input: RefineInput, proposal: RefineProposal): SourceBlock[] {
	const replaced = new Set(replacedBlocks(input, proposal));
	const at = input.blocks.findIndex(b => replaced.has(b));
	const kept = input.blocks.filter(b => !replaced.has(b));
	// Nothing replaced (runs no block held): before the block the proposal names, else after the page's own.
	const named = proposal.before === undefined ? -1 : kept.findIndex(b => b.id === proposal.before);
	const before = at >= 0 ? input.blocks.slice(0, at).filter(b => !replaced.has(b)).length : named >= 0 ? named : kept.length;
	const result = [...kept.slice(0, before), ...proposal.blocks, ...kept.slice(before)];
	// Reading positions follow the new order when the page carries them.
	return input.blocks.every(b => b.readingIndex !== undefined) ? result.map((b, i) => (b.readingIndex === i ? b : { ...b, readingIndex: i })) : result;
}

// Hyphens are left out: rejoining a word broken at a line end drops one, and that is not new text.
const letters = (t: string): string => [...t.replace(/[\s\-\u00ad]+/g, '')].sort().join('');

export function checkProposal(input: RefineInput, proposal: RefineProposal): string[] {
	const v: string[] = [];
	const replaced = replacedBlocks(input, proposal);
	const replacedSet = new Set(replaced);
	const owner = new Map<number, SourceBlock>();
	for (const b of input.blocks) for (const s of b.sourceSpanIds ?? []) if (!owner.has(s)) owner.set(s, b);

	// 1. scope
	for (const b of proposal.blocks) {
		for (const s of b.sourceSpanIds ?? []) {
			const o = owner.get(s);
			if (o && !replacedSet.has(o)) {
				v.push(`scope: ${b.id} takes run ${s} from ${o.id}`);
				break;
			}
		}
	}

	// 2. conservation
	const before = new Set(replaced.flatMap(b => b.sourceSpanIds ?? []));
	const after = new Map<number, number>();
	for (const b of proposal.blocks) for (const s of b.sourceSpanIds ?? []) after.set(s, (after.get(s) ?? 0) + 1);
	const lost = [...before].filter(s => !after.has(s));
	if (lost.length) v.push(`conservation: ${lost.length} runs lost (first ${lost[0]})`);
	const twice = [...after].filter(([, n]) => n > 1).map(([s]) => s);
	if (twice.length) v.push(`conservation: ${twice.length} runs held twice (first ${twice[0]})`);
	const runText = new Map(input.runs.map(r => [r.sid, r.text]));
	for (const b of proposal.blocks) {
		const ids = b.sourceSpanIds ?? [];
		if (!ids.length) {
			v.push(`conservation: ${b.id} has no runs`);
			continue;
		}
		if (letters(b.sourceText) !== letters(ids.map(s => runText.get(s) ?? '').join(''))) v.push(`conservation: ${b.id} text is not its runs' text`);
	}

	// 3. ir
	const result = applyProposal(input, proposal);
	const irBefore = validatePageIR({ pageIndex: input.pageIndex, blocks: [...input.blocks] }).length;
	const irAfter = validatePageIR({ pageIndex: input.pageIndex, blocks: result }).length;
	if (irAfter > irBefore) v.push(`ir: violations ${irBefore} -> ${irAfter}`);

	// 4. protected
	for (const b of replaced) if (isProtected(b)) v.push(`protected: ${b.id} (${b.preserveReason ?? b.sourceRegion?.kind})`);

	// 5. order
	const positions = replaced.map(b => input.blocks.indexOf(b)).sort((a, b) => a - b);
	if (positions.length && positions[positions.length - 1]! - positions[0]! + 1 !== positions.length) {
		v.push('order: the replaced blocks are not contiguous in reading order');
	}

	// 6. boundary
	const runRect = new Map(input.runs.map(r => [r.sid, r.rect]));
	for (const b of proposal.blocks) {
		const lines = (b.lineRectsPdf ?? []) as Rect[];
		if (!lines.length) {
			v.push(`boundary: ${b.id} has no line rectangles`);
			continue;
		}
		const own = (b.sourceSpanIds ?? []).map(s => runRect.get(s)).filter((r): r is Rect => !!r);
		const tol = 2;
		const area: Rect = own.length
			? [
				Math.min(...own.map(r => r[0])) - tol,
				Math.min(...own.map(r => r[1])) - tol,
				Math.max(...own.map(r => r[2])) + tol,
				Math.max(...own.map(r => r[3])) + tol
			]
			: [0, 0, 0, 0];
		const outside = lines.some(r =>
			r[0] < -tol || r[1] < -tol || r[2] > input.pageWidth + tol || r[3] > input.pageHeight + tol
			|| r[0] < area[0] || r[1] < area[1] || r[2] > area[2] || r[3] > area[3]
		);
		if (outside) v.push(`boundary: ${b.id} lies outside its runs or the page`);
	}
	return v;
}
