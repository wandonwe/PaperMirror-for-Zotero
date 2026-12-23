/**
 * 5.7 · sentences carried over a column or a page where the column stamps, the
 * owning regions or the reading order are wrong. Layouts from the corpus, the
 * words are made up.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildContinuityContexts, continuityLinks, pageContinuityNeeds } from '../../src/translation/sourceContinuity';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
let n = 0;
/** A paragraph of `lines` lines, its top `y` points under the top of a 792 pt page. */
function para(text: string, x: number, y: number, lines: number, extra: Partial<SourceBlock> & { lastWidth?: number } = {}, width = 200): SourceBlock {
	const { lastWidth, ...rest } = extra;
	const rects = Array.from({ length: lines }, (_, i) => {
		const top = 792 - y - i * 10;
		return [x, top - 9, x + (i === lines - 1 ? lastWidth ?? width : width), top] as Rect;
	});
	return {
		id: `b${n++}`,
		pageIndex: 3,
		order: n,
		type: 'paragraph',
		sourceText: text,
		fontSize: 9,
		column: 0,
		lineRectsPdf: rects,
		boundingBox: { x, y, width, height: lines * 10 },
		sourceRegion: { id: `r${x}`, kind: 'body-column', boundsPdf: [x, 60, x + width, 740] },
		...rest
	} as SourceBlock;
}
const links = (...pages: SourceBlock[][]) => continuityLinks(pages);

test('both columns stamped 0: the wrap is read from the page (3145 p14, 3244 p7)', () => {
	const left = para('The signal rises and peaks shortly after the', 50, 600, 8);
	const right = para('end of the injection and then falls again.', 300, 80, 8);
	assert.deepEqual(links([right, left]), [[left.id, right.id]]);
});

test('a page in two bands wraps inside each band (3098 p5)', () => {
	const upperLeft = para('The first band stops without the end of its', 50, 80, 6);
	const lowerLeft = para('The second band also stops short of the', 50, 500, 6);
	const upperRight = para('sentence, which is found at the right.', 300, 80, 6);
	const lowerRight = para('full stop that closes it.', 300, 500, 6);
	assert.deepEqual(links([upperLeft, lowerLeft, upperRight, lowerRight]).sort(), [[upperLeft.id, upperRight.id], [lowerLeft.id, lowerRight.id]].sort());
});

test('a wrap does not skip the column between (3145 p24)', () => {
	const one = para('Three things matter here: the duration,', 50, 600, 8, {}, 150);
	const two = para('A finished paragraph stands in the middle column.', 220, 300, 8, {}, 150);
	const three = para('are needed in the clinic.', 390, 80, 8, { column: 1 }, 150);
	assert.deepEqual(links([one, three, two]), []);
});

test('the page is left from its last column, though no region owns that text (2699 p10)', () => {
	const left = para('The method was tried in one single shot', 50, 600, 8);
	const right = para('acquisition and repeated during the inflow and', 300, 600, 8, { sourceRegion: undefined, column: -1 });
	const next = para('washout of the agent.', 50, 80, 8, { pageIndex: 4 });
	const found = links([left, right], [next]);
	assert.ok(found.some(([a, b]) => a === right.id && b === next.id), 'from the right column');
	assert.ok(!found.some(([a, b]) => a === left.id && b === next.id), 'not from the left column');
	// The translator asks for the neighbour page and gets the same context.
	assert.equal(pageContinuityNeeds([left, right]).next, true);
	assert.match(buildContinuityContexts([left, right], { next: [next] }).get(right.id)?.after ?? '', /^washout/);
});

test('a function word at the end carries an acronym, not a new paragraph (2699 p5, 3278 p3)', () => {
	const tail = para('In the second approach the area under the curve for', 50, 600, 8);
	assert.deepEqual(links([tail], [para('CTA was high in every group.', 50, 80, 8, { pageIndex: 4 })]).length, 1);
	assert.deepEqual(links([tail], [para('Statistical analysis was done with a common package.', 50, 80, 8, { pageIndex: 4 })]), []);
});

test('a numbered item opens; a number in a sentence goes on (3200 p170, 3009 p4)', () => {
	const tail = para('The values of the three groups were', 50, 600, 8);
	assert.deepEqual(links([tail], [para('5.10 Ternary codes that reach the bound.', 50, 80, 8, { pageIndex: 4 })]), []);
	assert.equal(links([tail], [para('0.83 (95% CI 0.68 to 0.93) in the last group.', 50, 80, 8, { pageIndex: 4 })]).length, 1);
});

test('a figure note that stops short of its column is not a broken sentence (3278 p7)', () => {
	const body = para('A finished paragraph over the full column.', 50, 80, 8);
	const note = para('All values remained unchanged after the correction', 50, 600, 2, { lastWidth: 120 });
	const right = para('grouped by vessel are given below.', 300, 80, 8);
	assert.deepEqual(links([body, note, right]), []);
});

test('narrow labels and index entries are not columns (3244 p7, 3225 p137)', () => {
	const a = para('indoor humidity in the', 50, 300, 2, {}, 60);
	const b = para('indoor humidity', 200, 300, 2, {}, 60);
	assert.deepEqual(links([a, b]), []);
});
