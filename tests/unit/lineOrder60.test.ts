import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupIntoLines, type SpanItem } from '../../src/reader/spanBlockBuilder';

/** A run of `text` from x to right, its top at `top`. */
const run = (text: string, x: number, right: number, top: number, size = 9): SpanItem => ({ text, rect: [x, top - size, right, top], fontSize: size });
const read = (items: SpanItem[]): string[] => groupIntoLines(items, 595, 792).map(l => l.items.map(i => i.text).join(' '));

/** Two columns of body text under what is set across the page. */
const columns = (from: number, n: number): SpanItem[] =>
	Array.from(
		{ length: n },
		(_, i) => [run(`left ${i} of the body in its column`, 51, 289, from - i * 12.5), run(`right ${i} of the body in its column`, 306, 544, from - i * 12.5)]
	).flat();

describe('TRACE 6.0 · lines read in their order', () => {
	it('keeps the short last line of a full-width paragraph between its lines (3278 p1)', () => {
		const wide = (n: string, top: number): SpanItem => run(`wide line ${n} of the abstract that goes on and`, 51, 544, top);
		const lines = read([
			...['a', 'b', 'c'].map((n, i) => wide(n, 700 - i * 12.5)),
			run('artery.', 51, 77, 662.5),
			...['d', 'e'].map((n, i) => wide(n, 650 - i * 12.5)),
			...columns(560, 14)
		]);
		assert.equal(lines.indexOf('artery.'), 3, lines.slice(0, 7).join(' | '));
	});

	it('leaves entries of a line each apart', () => {
		const lines = read([
			run('Department of Radiology, University Hospital, One Street, Some City, Country.', 51, 544, 700),
			run('Another Institute.', 51, 130, 687.5),
			run('Department of Medicine, University Hospital, Another Street, Some City, Country.', 51, 544, 675),
			...columns(600, 14)
		]);
		assert.ok(lines.indexOf('Another Institute.') > 1);
	});

	it('does not weld the longest line of a ragged column to the column beside it (3098 p7)', () => {
		const ends = [254, 289.4, 274, 272, 270, 269], right = [499, 501, 508, 505, 442, 495];
		// A table below runs over the gutter, so the page's own vote does not see one.
		const table = Array.from({ length: 24 }, (_, i) => [81, 181, 283, 386, 488].map(x => run('Some cell here', x, x + 70, 470 - i * 14))).flat();
		const lines = read([
			...ends.flatMap((r, i) => [run(`left ${i} text`, 76.5, r, 699 - i * 11.3), run(`right ${i} text`, 303.3, right[i]!, 699 - i * 11.3)]),
			...table
		]);
		assert.ok(lines.includes('left 1 text'), lines.slice(0, 8).join(' | '));
		assert.ok(lines.includes('right 1 text'));
	});

	it('leaves the number of a reference with its text', () => {
		const items = Array.from(
			{ length: 6 },
			(_, i) => [run(`${i + 1}.`, 51, 58, 700 - i * 12), run(`Author A, Author B. A title of entry ${i}`, 68, 280, 700 - i * 12)]
		).flat();
		assert.ok(read(items).every(l => /^\d\. Author/.test(l)));
	});
});
