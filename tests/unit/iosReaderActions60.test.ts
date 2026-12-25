/**
 * TRACE 6.0 (iOS M5b): the reader's new actions — the library title, the
 * pages a translated PDF is made of, the explanation's language.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportPages, isSectionLabel, meaningfulTitle, paperTitle } from '../../src/web/readerActions';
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

test('the kind of article printed above a title is not the title (iOS library)', () => {
	for (const label of [
		'ORIGINAL ARTICLE',
		'Original Research',
		'REVIEW ARTICLE',
		'Research Article | Open Access',
		'Technical Note',
		'Brief Communication',
		'Scientific Reports',
		'Letter to the Editor',
		'OPEN ACCESS',
		'临床研究'
	]) {
		assert.equal(isSectionLabel(label), true, label);
		assert.equal(meaningfulTitle(label), '', label);
	}
	for (const real of [
		'Review of photon-counting CT',
		'Research on low-dose CT',
		'A Case Report of Silent Sinus Syndrome',
		'Open Access Publishing in Radiology',
		'REVIEW OF PHOTON-COUNTING CT',
		'冠状动脉成像的临床研究进展'
	]) {
		assert.equal(isSectionLabel(real), false, real);
		assert.equal(meaningfulTitle(real), real, real);
	}
	assert.equal(meaningfulTitle('ORIGINAL ARTICLE Deep learning for coronary CT'), 'Deep learning for coronary CT');
	assert.equal(meaningfulTitle('RESEARCH Open Access Deep learning for coronary CT'), 'Deep learning for coronary CT');
	assert.equal(meaningfulTitle('REVIEW ARTICLE MRI of the brain'), 'MRI of the brain');
	assert.equal(meaningfulTitle('MRI of the brain'), 'MRI of the brain');
	const blocks = [
		{ type: 'title', sourceText: 'ORIGINAL ARTICLE' },
		{ type: 'heading', sourceText: 'Abstract and more' },
		{ type: 'title', sourceText: 'Deep learning for coronary CT' }
	];
	assert.equal(paperTitle('Untitled', blocks), 'Deep learning for coronary CT');
	assert.equal(paperTitle('Original Article', blocks.slice(0, 2)), '');
	assert.equal(paperTitle('Photon-counting CT of the lung', blocks), 'Photon-counting CT of the lung');
});

test('the app hides the same labels in titles kept earlier', () => {
	const of = (file: string, start: string, end: string) => {
		const text = readFileSync(join(process.cwd(), file), 'utf8');
		const from = text.indexOf(start) + start.length;
		return text.slice(from, text.indexOf(end, from));
	};
	const ts = of('src/web/readerActions.ts', 'const SECTION_LABEL = /', '/;');
	assert.ok(ts.length > 100);
	assert.equal(of('ios/PaperMirror/PaperMeta.swift', 'static let pattern = #"', '"#'), ts);
});
