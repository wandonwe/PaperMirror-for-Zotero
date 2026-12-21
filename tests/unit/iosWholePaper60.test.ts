/**
 * TRACE 6.0 (iOS M5d): translating the whole paper — every page once, the
 * page in view first, pages already done counted and not asked again, a
 * failed page reported and passed, progress once per page, stoppable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WholePaper, type WholeProgress } from '../../src/web/wholePaper';

function paper(total: number, outcome: (i: number) => 'done' | 'error') {
	const asked: number[] = [], reports: WholeProgress[] = [];
	const whole: WholePaper = new WholePaper(total, async i => {
		asked.push(i);
		setTimeout(() => whole.note(i, outcome(i)), 1);
	}, p => reports.push(p));
	return { whole, asked, reports };
}

test('every page once, from the page in view round to it; progress page by page', async () => {
	const { whole, asked, reports } = paper(5, () => 'done');
	whole.note(3, 'done'); // already translated while reading
	const last = await whole.run(2);
	assert.deepEqual(asked, [2, 4, 0, 1], 'page 4 (index 3) was done: not asked again');
	assert.deepEqual(last, { done: 5, total: 5, failed: 0, page: 0, running: false });
	assert.ok(reports.length <= 2 + asked.length, 'one report per page, plus start and end');
	assert.deepEqual(reports.filter(r => r.running).map(r => r.page), [3, 3, 5, 1, 2]);
});

test('a failed page is reported and passed; stop ends after the page under way', async () => {
	const { whole, asked } = paper(4, i => (i === 1 ? 'error' : 'done'));
	const last = await whole.run(0);
	assert.equal(last.failed, 1);
	assert.equal(last.done, 3);
	assert.deepEqual(asked, [0, 1, 2, 3]);
	const second = paper(6, () => 'done');
	const run = second.whole.run(0);
	setTimeout(() => second.whole.stop(), 0);
	const stopped = await run;
	assert.ok(stopped.done < 6 && second.asked.length < 6, `stopped early: ${second.asked}`);
	assert.equal(stopped.running, false);
});
