import test from 'node:test';
import assert from 'node:assert/strict';
import { pageAt } from '../../src/web/pageAt';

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
