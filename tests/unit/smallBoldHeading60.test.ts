/**
 * TRACE P2 (A12) · a short bold line over text of its own size is a heading,
 * whatever its size against the body: the back-matter heads of 2757 p7
 * ("Abbreviations", "Authors’ contributions", "Competing interests") are set
 * at 7.5 pt over 7.5 pt notes on a 10 pt page and came out as paragraphs. A
 * bold line ending a sentence carried from above, a bold running head in the
 * page margin, or one with figures in it is not taken.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import type { SpanItem } from '../../src/reader/spanBlockBuilder';

const item = (x1: number, x2: number, y: number, text: string, size: number, bold = false): SpanItem => ({
	text,
	rect: [x1, y, x2, y + size],
	fontSize: size,
	...(bold ? { bold: true } : {})
});

function page(extra: SpanItem[]) {
	const items: SpanItem[] = [];
	for (let i = 0; i < 24; i++) items.push(item(70, 520, 740 - i * 12, `Body text line ${i} of the closing section runs across the whole column here.`, 10));
	items.push(...extra);
	return structureSpanPage(
		{ items, pageWidth: 595, pageHeight: 794 },
		{ pageIndex: 6, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 10 }
	);
}

test('a small bold head over notes of its size is a heading', () => {
	const r = page([
		item(70, 140, 420, 'Acknowledgements', 7.5, true),
		item(70, 520, 410, 'The authors thank the medical writers for their help with the manuscript draft and', 7.5),
		item(70, 400, 401, 'the figures of this review article.', 7.5),
		item(70, 160, 385, 'Competing interests', 7.5, true),
		item(70, 520, 375, 'The authors declare that they have no competing interests related to this work.', 7.5)
	]);
	for (const head of ['Acknowledgements', 'Competing interests']) assert.equal(r.blocks.find(b => b.sourceText === head)?.type, 'heading', head);
	assert.ok(r.blocks.some(b => b.sourceText.startsWith('The authors thank') && b.type === 'paragraph'));
});

test('not a heading: with figures, or in the margin', () => {
	const r = page([
		item(70, 200, 420, 'Radiology 2010; 256:32', 7.5, true),
		item(70, 520, 410, 'Published online before print and available at the journal website for readers.', 7.5),
		item(70, 200, 30, 'Instructions for Use', 7.5, true),
		item(70, 520, 20, 'Copyright notice and distribution terms of the manual printed at the page foot.', 7.5)
	]);
	assert.notEqual(r.blocks.find(b => b.sourceText.startsWith('Radiology 2010'))?.type, 'heading');
	assert.notEqual(r.blocks.find(b => b.sourceText.startsWith('Instructions for Use'))?.type, 'heading');
});
