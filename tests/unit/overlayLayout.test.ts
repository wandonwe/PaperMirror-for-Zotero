import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupLineRects, rectToCssBox, type PdfRect } from '../../src/reader/overlayLayout';

/** Lines flowing down one column: same x, decreasing y. */
function column(x: number, topY: number, lines: number, lineHeight = 12, width = 200): PdfRect[] {
	return Array.from({ length: lines }, (_, i) => {
		const y2 = topY - i * lineHeight;
		return [x, y2 - lineHeight * 0.8, x + width, y2] as PdfRect;
	});
}

test('single-column paragraph groups into one run', () => {
	const runs = groupLineRects(column(50, 700, 5));
	assert.equal(runs.length, 1);
	assert.equal(runs[0]!.lineCount, 5);
	// union spans all five lines
	assert.ok(runs[0]!.rect[3] - runs[0]!.rect[1] > 12 * 4);
});

test('paragraph wrapping across two columns yields two runs', () => {
	const left = column(50, 200, 3); // bottom of the left column
	const right = column(320, 700, 4); // top of the right column
	const runs = groupLineRects([...left, ...right]);
	assert.equal(runs.length, 2, 'left and right column are separate boxes');
	assert.equal(runs[0]!.lineCount, 3);
	assert.equal(runs[1]!.lineCount, 4);
	// The two boxes must not overlap horizontally (no painting across the gutter)
	assert.ok(runs[0]!.rect[2] <= runs[1]!.rect[0]);
});

test('a page-column break (same x, jump upward) also splits', () => {
	const bottom = column(50, 120, 2);
	const top = column(50, 700, 2);
	const runs = groupLineRects([...bottom, ...top]);
	assert.equal(runs.length, 2);
});

test('empty or malformed input is tolerated', () => {
	assert.deepEqual(groupLineRects([]), []);
	assert.equal(groupLineRects([[NaN, 0, 1, 1] as PdfRect]).length, 0);
});

// ---- geometry & sizing ------------------------------------------------------

test('rectToCssBox normalises corners and applies padding', () => {
	const box = rectToCssBox([120, 40], [20, 90], 2);
	assert.equal(box.left, 18);
	assert.equal(box.top, 38);
	assert.equal(box.width, 104);
	assert.equal(box.height, 54);
});
