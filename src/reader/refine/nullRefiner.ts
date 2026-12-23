/**
 * TRACE P3 (C4) · a refiner that changes nothing: it takes the page's first
 * block and proposes it back unchanged, so the whole chain — registry, gate,
 * diagnostics — runs on every page while the output stays byte-identical.
 */
import type { SingleRefiner } from './types';

export const nullRefiner: SingleRefiner = {
	id: 'null',
	version: 1,
	applies: input => input.blocks.length > 0,
	refine: input => {
		const first = input.blocks[0]!;
		return { scope: [...(first.sourceSpanIds ?? [])], blocks: [first], note: 'echo of the first block' };
	}
};
