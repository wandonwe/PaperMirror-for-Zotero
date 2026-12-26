/**
 * TRACE 6.0 (iOS reading view): a page read in one column — left column, then
 * right; what spans both parts what is above from what is below; a heading
 * hung out to the left, notes in the margin and running heads do not mislead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBrokenUp, readingOrderOf, runningHeads, startBox, type Box } from '../../src/web/articleOrder';
import type { SourceBlock } from '../../src/types/models';

const box = (left: number, right: number, top: number, bottom: number): Box => ({ left, right, top, bottom });
const L = (top: number, bottom: number) => box(50, 290, top, bottom), R = (top: number, bottom: number) => box(305, 545, top, bottom);

test('two columns: down the left, then down the right, however the blocks came', () => {
	assert.deepEqual(readingOrderOf([R(100, 120), L(100, 300), R(130, 400), L(310, 500)]), [1, 3, 0, 2]);
});

test('a title, an abstract and a table across both columns part the page', () => {
	const page = [box(50, 545, 60, 90), R(100, 300), L(100, 300), box(50, 545, 320, 420), R(440, 700), L(440, 700)];
	assert.deepEqual(readingOrderOf(page), [0, 2, 1, 3, 5, 4]);
});

test('two columns above, three below (references): each part in its own columns', () => {
	const page = [L(90, 260), R(90, 120), R(130, 200), box(50, 200, 300, 500), box(215, 370, 300, 500), box(385, 545, 300, 500)];
	assert.deepEqual(readingOrderOf(page), [0, 1, 2, 3, 4, 5]);
});

test('a heading hung out to the left of its text is not a column', () => {
	const page = [box(150, 520, 60, 275), box(90, 153, 293, 305), box(90, 210, 310, 322), box(150, 520, 325, 500)];
	assert.deepEqual(readingOrderOf(page), [0, 1, 2, 3]);
});

test('a picture across both columns: the text above it first, in both columns', () => {
	const page = [L(80, 150), L(470, 540), R(80, 140), R(470, 540)];
	assert.deepEqual(readingOrderOf(page, [box(50, 545, 200, 380)]), [0, 2, 1, 3]);
});

const block = (id: string, text: string, y: number, extra: Partial<SourceBlock> = {}): SourceBlock =>
	({ id, pageIndex: 0, order: 0, type: 'paragraph', sourceText: text, boundingBox: { x: 50, y, width: 200, height: 9 }, ...extra }) as SourceBlock;

test('a paragraph that goes on in the next column starts where its first lines are', () => {
	const start = startBox(block('p', 'x', 0, { lineRectsPdf: [[50, 100, 290, 110], [50, 88, 290, 98], [305, 700, 545, 710]] }));
	assert.deepEqual(start, { left: 50, right: 290, top: -110, bottom: -88 });
});

test('running heads and page numbers are not read; a first line that merely stands high is', () => {
	const pages = [
		[block('a', 'Smith et al. Journal 12', 30), block('b', 'The dose was halved.', 60), block('n', '4', 770)],
		[block('c', 'Smith et al. Journal 13', 30), block('d', 'Results were the same in both.', 60)]
	];
	assert.deepEqual(runningHeads(pages, [792, 792]).map(s => [...s].sort()), [['a', 'n'], ['c']]);
});

test('a page cut up line by line is shown as printed', () => {
	const line = (i: number, end = ''): SourceBlock =>
		block(`l${i}`, `a line of a paragraph that goes on${end}`, 100 + i * 12, { lineRectsPdf: [[50, 0, 290, 9]] });
	assert.equal(isBrokenUp([...Array(12).keys()].map(i => line(i, i % 6 === 5 ? '.' : ''))), true);
	assert.equal(isBrokenUp([...Array(12).keys()].map(i => line(i, '.'))), false);
	assert.equal(isBrokenUp([line(0), line(1)]), false);
});
