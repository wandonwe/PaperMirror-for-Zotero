import test from 'node:test';
import assert from 'node:assert/strict';
import { pageAt, readingLine } from '../../src/web/pageAt';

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
