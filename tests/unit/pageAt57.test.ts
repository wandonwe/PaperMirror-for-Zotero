import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageAt, readingLine, scrollAfterResize, scrollForInset, TOP_ROOM } from '../../src/web/pageAt';

const pages = [1, 2, 3].map(page => ({ page, bottom: page * 800 }));

test('the page in view is the one across the middle of the view', () => {
	assert.equal(pageAt(pages, 400, 12), 1);
	assert.equal(pageAt(pages, 806, 12), 1);
	assert.equal(pageAt(pages, 820, 12), 2);
});

test('past the end of the paper it stays the last page, not the first', () => {
	assert.equal(pageAt(pages, 2500, 12), 3);
	assert.equal(pageAt([], 100, 12), 1);
});

// iOS audit 2026-12-24: on an iPad's open book two pages fit in the view, and its middle lay on page 2.
test('small pages: a paper just opened is on page 1, page 2 when jumped to, the last at the end', () => {
	const small = Array.from({ length: 16 }, (_, i) => ({ page: i + 1, bottom: 60 + (i + 1) * 542 }));
	const at = (top: number) => pageAt(small, readingLine({ top, height: 1210, under: top + 80, maxTop: 60 + 16 * 542 - 1210 }, 530), 12);
	assert.equal(at(0), 1);
	assert.equal(at(60 + 542 - 80), 2);
	assert.equal(at(60 + 16 * 542 - 1210), 16);
});

test('a page about as tall as the view: the middle still decides', () => {
	assert.equal(readingLine({ top: 0, height: 800, under: 100, maxTop: 5000 }, 1000), 400);
	assert.equal(readingLine({ top: 0, height: 800, under: 100, maxTop: 0 }, 300), 250);
});

// 2026-12-25: on an iPad the first lines of a paper just opened were under the bars.
test('the bars get their height: the head of the paper stays under them, a place further down where it was', () => {
	assert.equal(scrollForInset(0, 32, 74), 0);
	assert.equal(scrollForInset(4, 32, 74), 0);
	assert.equal(scrollForInset(600, 32, 74), 642);
	assert.equal(scrollForInset(20, 110, 60), 0);
	// 0.2: a paper opened at page 2 before the bars' height was known came to stand under them.
	assert.equal(scrollForInset(600, 0, 89, true), 600);
	const css = readFileSync('src/web/reader.html', 'utf8');
	assert.ok(
		css.includes(`padding: calc(var(--pm-top, 0px) + ${TOP_ROOM}px)`) && css.includes(`scroll-margin-top: calc(var(--pm-top, 0px) + ${TOP_ROOM}px)`),
		'a jump to page 1 is the head of the paper'
	);
});

test('the pages get half the width: the same line stays under the bars, the head of the paper its head', () => {
	assert.equal(scrollAfterResize({ scrollY: 0, past: -8, height: 1080 }, { top: 94, height: 532 }, 86), 0);
	// 40% down page 2, and in the gap above it.
	assert.equal(scrollAfterResize({ scrollY: 1528, past: 432, height: 1080 }, { top: 634, height: 532 }, 86), 634 + 212.8 - 86);
	assert.equal(scrollAfterResize({ scrollY: 1088, past: -8, height: 1080 }, { top: 634, height: 532 }, 86), 634 - 8 - 86);
});
