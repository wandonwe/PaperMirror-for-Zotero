/**
 * TRACE 6.0 (B2, external review 1.4) · refiners were a module-level registry:
 * every reader, the corpus tool and the evaluator shared one list, and
 * configuring one (a reader opening with a different preference, an `--vs`
 * evaluation run) silently changed the others — including the signature in
 * every other reader's structure cache key. Each caller now holds its own
 * frozen set and passes it in with the page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as registry from '../../src/reader/refine/registry';
import { builtinRefiners, DEFAULT_REFINERS } from '../../src/reader/refine/builtin';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import type { Refiner } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];

test('two refiner configurations do not change each other', () => {
	const a = builtinRefiners(['rotated-table']);
	const before = registry.refinerSignature(a.refiners);
	const b = builtinRefiners([]);
	const c = builtinRefiners([...DEFAULT_REFINERS]);
	assert.equal(registry.refinerSignature(a.refiners), before, 'configuring others leaves the first alone');
	assert.equal(before, 'rotated-table@2');
	assert.equal(registry.refinerSignature(b.refiners), '');
	assert.equal(b.mode, 'off');
	// The structure cache key keeps the string format it had (old caches stay valid).
	assert.equal(registry.refinerSignature(c.refiners), 'rotated-table@2,table-spill@2');
	assert.ok(Object.isFrozen(a.refiners) && Object.isFrozen(a.refiners.entries), 'a set cannot be changed after it is made');
});

test('there is no shared registry left to configure', () => {
	assert.equal((registry as Record<string, unknown>).registerRefiner, undefined);
	assert.equal((registry as Record<string, unknown>).clearRefiners, undefined);
	assert.equal((registry as Record<string, unknown>).enabledRefinerSignature, undefined);
});

/** Splits the page's first block in two: visible in the output when it runs. */
const halve: Refiner = {
	id: 'halve',
	version: 1,
	applies: input => input.blocks.length > 0 && (input.blocks[0]!.sourceSpanIds?.length ?? 0) >= 2,
	refine: input => {
		const first = input.blocks[0]!;
		const ids = first.sourceSpanIds ?? [];
		const runs = ids.map(id => input.runs.find(r => r.sid === id)!);
		const half = Math.ceil(ids.length / 2);
		const part = (from: number, to: number, k: number): SourceBlock => ({
			...first,
			id: `${first.id}-half-${k}`,
			sourceText: runs.slice(from, to).map(r => r.text).join(' '),
			sourceSpanIds: ids.slice(from, to),
			lineRectsPdf: runs.slice(from, to).map(r => r.rect)
		});
		return { scope: [...ids], blocks: [part(0, half, 0), part(half, ids.length, 1)] };
	}
};

test('pages structured with different sets, interleaved, each get their own refiners', () => {
	const items = Array.from({ length: 12 }, (_, i) => ({
		text: `line ${i} of the paragraph text that runs on.`,
		rect: [70, 700 - i * 11.5, 520, 709.5 - i * 11.5] as Rect,
		fontSize: 9.5
	}));
	const page = { items, pageWidth: 595, pageHeight: 794 };
	const ctx = { pageIndex: 0, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 9.5 };
	const withHalve = registry.makeRefinerSet([{ refiner: halve, enabled: true }]);
	const without = registry.NO_REFINERS;
	const first = structureSpanPage(page, { ...ctx, refine: 'on', refiners: withHalve });
	const second = structureSpanPage(page, { ...ctx, refine: 'on', refiners: without });
	const third = structureSpanPage(page, { ...ctx, refine: 'on', refiners: withHalve });
	assert.ok(first.blocks.some(b => b.id.includes('-half-')), `halve applied: ${JSON.stringify(first.refine)}`);
	assert.ok(!second.blocks.some(b => b.id.includes('-half-')), 'the other set runs nothing');
	assert.deepEqual(second.refine, []);
	assert.deepEqual(third.blocks, first.blocks, 'the first set is unaffected by the second');
});
