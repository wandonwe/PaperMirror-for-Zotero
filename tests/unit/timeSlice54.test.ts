/**
 * 5.4: sliceEach runs work in order and yields once a slice used its budget —
 * so a placement pass over 24 paragraphs is many short tasks, not one long one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sliceEach } from '../../src/ui/timeSlice';

test('items run in order; the loop yields whenever a slice reaches its budget', async () => {
	let clock = 0;
	const done: number[] = [];
	let yields = 0;
	const ok = await sliceEach([1, 2, 3, 4, 5, 6], (n) => {
		done.push(n);
		clock += 25; // each item costs 25 ms
	}, { now: () => clock, budgetMs: 40, live: () => true, yieldNow: async () => void yields++ });
	assert.equal(ok, true);
	assert.deepEqual(done, [1, 2, 3, 4, 5, 6]);
	assert.equal(yields, 3, 'every second item crosses 40 ms');
});

test('a stale run stops before the next item and reports it', async () => {
	let live = true;
	const done: number[] = [];
	const ok = await sliceEach([1, 2, 3], (n) => {
		done.push(n);
		if (n === 1) live = false;
	}, { now: () => 0, live: () => live, yieldNow: async () => {} });
	assert.equal(ok, false);
	assert.deepEqual(done, [1]);
});
