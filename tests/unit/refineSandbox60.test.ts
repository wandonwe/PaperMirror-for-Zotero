/**
 * TRACE 6.0 acceptance · Zotero's plugin sandbox has no `performance`.
 * runRefiners timed each refiner with performance.now(), threw a
 * ReferenceError on every page on device, and every page fell back to another
 * extraction path (no rotated table, no figure labels). It must run without
 * `performance`, and a refiner that throws must leave the rules' blocks alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearRefiners, registerRefiner, runRefiners } from '../../src/reader/refine/registry';
import type { RefineInput, Refiner } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';

const input: RefineInput = {
	pageIndex: 0,
	pageWidth: 612,
	pageHeight: 792,
	runs: [{ sid: 0, text: 'Body text.', rect: [72, 700, 200, 710] }],
	blocks: [
		{
			id: 'b0',
			pageIndex: 0,
			order: 0,
			type: 'paragraph',
			sourceText: 'Body text.',
			sourceSpanIds: [0],
			lineRectsPdf: [[72, 700, 200, 710]]
		} as SourceBlock
	],
	confidence: { level: 'high', points: 0, signals: {}, suspects: [], faults: [], stats: {} } as unknown as RefineInput['confidence']
};
const quiet: Refiner = { id: 'quiet', version: 1, applies: () => true, refine: () => null };
const broken: Refiner = {
	id: 'broken',
	version: 1,
	applies: () => true,
	refine: () => {
		throw new Error('boom');
	}
};

test('refiners run where there is no performance clock', () => {
	const saved = Object.getOwnPropertyDescriptor(globalThis, 'performance');
	Object.defineProperty(globalThis, 'performance', { value: undefined, configurable: true, writable: true });
	try {
		clearRefiners();
		registerRefiner(quiet, { enabled: true });
		const r = runRefiners(input, 'on');
		assert.equal(r.blocks.length, 1);
		assert.equal(r.diagnostics[0]!.outcome, 'no-change');
	}
	finally {
		if (saved) Object.defineProperty(globalThis, 'performance', saved);
		clearRefiners();
	}
});

test('a refiner that throws leaves the page as the rules made it', () => {
	clearRefiners();
	registerRefiner(broken, { enabled: true });
	registerRefiner(quiet, { enabled: true });
	const r = runRefiners(input, 'on');
	assert.deepEqual(r.blocks.map(b => b.id), ['b0']);
	assert.equal(r.diagnostics[0]!.outcome, 'rejected');
	assert.match(r.diagnostics[0]!.violations[0]!, /boom/);
	assert.equal(r.diagnostics[1]!.outcome, 'no-change');
	clearRefiners();
});
