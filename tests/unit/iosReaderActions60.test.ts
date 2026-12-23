/**
 * TRACE 6.0 (iOS M5b): the reader's new actions — the library title, the
 * pages a translated PDF is made of, the explanation's language.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportPages, meaningfulTitle } from '../../src/web/readerActions';
import type { PageTranslationState } from '../../src/translation/translationManager';

test('a title worth showing: real titles kept; file names, placeholders and fragments dropped', () => {
	assert.equal(meaningfulTitle('Attention Is All You Need'), 'Attention Is All You Need');
	assert.equal(meaningfulTitle('  Deep   Residual Learning\n for Image Recognition '), 'Deep Residual Learning for Image Recognition');
	for (const bad of ['', 'Untitled', 'Microsoft Word - draft_v3.docx', 'paper.pdf', 'main.tex', 'pmed.0020124', 'Short']) {
		assert.equal(meaningfulTitle(bad), '', bad);
	}
});

test('the translated PDF is made of the translated pages, with the translations as shown (shortened ones included)', () => {
	const state = (pageIndex: number, translations: [string, string][], compressed: [string, { full: string; text: string }][] = []) =>
		({
			pageIndex,
			blocks: [{ id: 'a' }, { id: 'b' }],
			translations: new Map(translations),
			compressed: new Map(compressed)
		}) as unknown as PageTranslationState;
	const pages = exportPages([state(0, [['a', 'long'], ['b', 'B']], [['a', { full: 'long', text: 'short' }]]), state(3, [])]);
	assert.deepEqual([...pages.keys()], [0], 'a page with nothing translated is left out');
	assert.equal(pages.get(0)?.translations.get('a'), 'short');
	assert.equal(pages.get(0)?.translations.get('b'), 'B');
	assert.equal(pages.get(0)?.blocks.length, 2);
});
