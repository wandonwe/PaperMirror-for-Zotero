/**
 * TRACE 6.0 (A1) · the evaluation scores the pipeline the plugin runs unless
 * told otherwise: image rectangles on, the default refiners on. Before, it ran
 * without images and without refiners unless flags were given, so every
 * reported "rules only" number was measured on an input the plugin never sees.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evalConfigFromArgs, withoutVs } from '../../src/eval/config';
import { DEFAULT_REFINERS } from '../../src/reader/refine/builtin';

test('no flags: as the plugin runs', () => {
	assert.deepEqual(evalConfigFromArgs([]), { images: true, refiners: [...DEFAULT_REFINERS], shadow: false });
});

test('flags turn parts off or name the refiners', () => {
	assert.deepEqual(evalConfigFromArgs(['--rules-only', '--no-images']), { images: false, refiners: [], shadow: false });
	assert.deepEqual(evalConfigFromArgs(['--refiners', 'figure-labels,nonsense']).refiners, ['figure-labels']);
	assert.deepEqual(evalConfigFromArgs(['--refiners', '']).refiners, []);
});

test('the older spelling still works', () => {
	assert.deepEqual(evalConfigFromArgs(['--refine', 'on', '--enable-rotated-table']).refiners, ['rotated-table']);
	assert.equal(evalConfigFromArgs(['--refine', 'shadow', '--enable-table-spill']).shadow, true);
});

test('a single flag given to --vs is not read as the main configuration', () => {
	const argv = ['node', 'eval.mjs', '--gold', 'g', '--vs', '--rules-only'];
	assert.deepEqual(evalConfigFromArgs(withoutVs(argv)).refiners, [...DEFAULT_REFINERS], 'the main run keeps the default refiners');
	assert.deepEqual(withoutVs(argv), ['node', 'eval.mjs', '--gold', 'g']);
	assert.deepEqual(withoutVs(['a', '--no-images']), ['a', '--no-images']);
});
