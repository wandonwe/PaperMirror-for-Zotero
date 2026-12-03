/**
 * 6.0 acceptance · 2699 p9 "动态CTP": a one-line box about as tall as its font
 * passed the fit ladder at line-height 1.24 and lost the bottom of its glyphs
 * (23 px on device). For a box one line tall, the line-heights that fit inside
 * it are tried first.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ladderFor, oneLineFirst } from '../../src/ui/strictPageReplacement';

test('a one-line box tries the line-heights that fit inside it first', () => {
	const steps = ladderFor(1.0);
	assert.ok(steps[0]!.lineHeight > 1.1, 'the shared ladder starts loose');
	const ordered = oneLineFirst(steps, 8.37, 8.4);
	assert.ok(ordered[0]!.lineHeight * 8.4 <= 8.37 + 0.5, `first step ${ordered[0]!.lineHeight}`);
	assert.equal(ordered.length, steps.length);
	assert.deepEqual([...ordered].sort((a, b) => a.lineHeight - b.lineHeight), [...steps].sort((a, b) => a.lineHeight - b.lineHeight));
});

test('a paragraph box keeps the usual order', () => {
	const steps = ladderFor(1.0);
	assert.deepEqual(oneLineFirst(steps, 40, 8.4), steps);
});

test('a one-line box under the block\'s own line spacing gets a line exactly its height first', () => {
	const steps = ladderFor(1.24);
	const ordered = oneLineFirst(steps, 8.37, 8.4);
	assert.equal(ordered.length, steps.length + 1);
	assert.equal(ordered[0]!.lineHeight, 1.0);
	assert.deepEqual(ordered.slice(1), steps);
});
