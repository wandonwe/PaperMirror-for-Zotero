/**
 * TRACE 6.0 (iOS M5b): the reader's new actions — the library title, the
 * pages a translated PDF is made of, the explanation's language.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSectionLabel, meaningfulTitle, paperTitle, titleBlocks } from '../../src/web/paperTitle';
import { exportPages } from '../../src/web/readerActions';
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
	assert.equal(paperTitle('Deep Learning for Coronary CT', blocks), 'Deep Learning for Coronary CT');
});

test('a journal, a publisher or its section is not the title; the largest title on the page is', () => {
	for (const name of [
		'Medical physics',
		'ORIGINAL ARTICLE Medical physics',
		'Cardiovascular Diabetology',
		'Journal of Cardiovascular Computed Tomography',
		'LIPPINCOTT WILLIAMS AND WILKINS',
		'PowerPoint-Präsentation',
		'INTRODUCTION Ischemic strokes constitute approximately 85% of all strokes'
	]) {
		assert.equal(meaningfulTitle(name), '', name);
	}
	for (const real of [
		'Sarcopenia and Cardiovascular Diseases',
		'The meaning of blood pressure',
		'Journal clubs in radiology training: a survey of ninety residents',
		'原发性系统性血管炎的肺部表现'
	]) assert.equal(meaningfulTitle(real), real);
	const at = (type: string, sourceText: string, height: number) => ({
		type,
		sourceText,
		lineRectsPdf: [[0, 0, 100, height]] as [number, number, number, number][]
	});
	const page = [
		at('heading', 'ORIGINAL ARTICLE', 13),
		at('title', 'Medical physics', 16),
		at('title', 'Proceedings of the Spring Meeting', 24),
		at('title', 'Spectral localizer radiographs for liver fat', 20),
		at('title', 'Li Chen, Ann Lee, Bo Xu', 20),
		at('paragraph', 'We measured the liver of forty patients.', 9)
	];
	const title = 'Spectral localizer radiographs for liver fat';
	assert.equal(paperTitle('', page), title);
	// The file's own title: a template's or another paper's is not believed, the printed one is (with its own spelling).
	assert.equal(paperTitle('Template for authors of articles', page), title);
	assert.equal(paperTitle('Spectral Localizer Radiographs for Liver Fat', page), 'Spectral Localizer Radiographs for Liver Fat');
	assert.equal(paperTitle('Spectral localizer radiographs', []), 'Spectral localizer radiographs');
	// No block was taken for a title: much larger type is one.
	const loose = [
		at('paragraph', 'Postoperative images of the hip', 21),
		at('paragraph', 'Text of the paper here.', 9),
		at('paragraph', 'More text of the paper.', 9)
	];
	assert.equal(paperTitle('', loose), 'Postoperative images of the hip');
	assert.equal(paperTitle('', loose.slice(1)), '');
});

test('the app judges titles kept earlier by the same expressions', () => {
	const ts = readFileSync(join(process.cwd(), 'src/web/paperTitle.ts'), 'utf8');
	const swift = readFileSync(join(process.cwd(), 'ios/DuoLeaf/PaperTitle.swift'), 'utf8');
	for (const [here, there] of [['SECTION_LABEL', 'sectionLabel'], ['JOURNAL_NAME', 'journalName'], ['NOT_A_TITLE', 'notATitle']]) {
		const own = new RegExp(`const ${here} = /(.*)/;`).exec(ts)?.[1];
		assert.ok(own && own.length > 100, here);
		assert.equal(new RegExp(`static let ${there} = #"(.*)"#`).exec(swift)?.[1], own);
	}
});

test('0.3: the translated title is taken from the blocks that make up the whole title, or not at all', () => {
	const page = [
		{ type: 'title', sourceText: 'Heart Rate and Image Quality' },
		{ type: 'title', sourceText: 'in Coronary CT' },
		{ type: 'heading', sourceText: 'Abstract' },
		{ type: 'paragraph', sourceText: 'Heart rate' }
	] as Parameters<typeof titleBlocks>[1];
	assert.deepEqual(titleBlocks('Heart rate and image quality in coronary CT', page).map(b => b.sourceText), [
		'Heart Rate and Image Quality',
		'in Coronary CT'
	]);
	assert.deepEqual(titleBlocks('Heart Rate and Image Quality in Coronary CT: A Study of Many Things', page), []);
	assert.deepEqual(titleBlocks('', page), []);
});
