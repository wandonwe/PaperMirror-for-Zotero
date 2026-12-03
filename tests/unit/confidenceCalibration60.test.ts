/**
 * TRACE D5 · confidence calibrated on the annotated dev set (128 pages).
 *
 * 1. "giant" counted a block's length. Since A5 a region keeps its indented
 *    paragraph breaks, so a block of four ordinary paragraphs passed 2500
 *    characters and was flagged as merged: 10 of the 13 flagged dev pages had
 *    no missed break. It now measures the longest paragraph, in prose only.
 * 2. A table printed sideways is dropped whole (2897 p15, 3145 p20, 3386 p9):
 *    every character of it lost, and the page still read "high". The drop is
 *    now a signal of its own, worth a low page and routed as 'rotated-table'.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPageStructure, GIANT_CHARS, longestParagraph } from '../../src/reader/structureConfidence';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import type { SourceBlock } from '../../src/types/models';

const para = (n: number) => 'word '.repeat(Math.ceil(n / 5)).slice(0, n).trim() + '.';
const block = (
	id: string,
	text: string,
	extra: Partial<SourceBlock> = {}
): SourceBlock => ({ id, pageIndex: 0, order: 0, type: 'paragraph', sourceText: text, translationMode: 'translate', ...extra } as SourceBlock);
const base = { breaks: [], pageWidth: 612, bodyFontSize: 10, styleReady: true };

test('longest paragraph: paragraphs are kept apart by a blank line', () => {
	assert.equal(longestParagraph('abc\n\nabcde\n \nab'), 5);
	assert.equal(longestParagraph(''), 0);
});

test('a block of several ordinary paragraphs is not a giant; one long paragraph is', () => {
	const four = [900, 900, 900, 900].map(para).join('\n\n');
	assert.ok(four.length > GIANT_CHARS);
	const c = assessPageStructure({ ...base, blocks: [block('a', four)] });
	assert.equal(c.signals.giant, undefined);
	assert.equal(c.level, 'high');
	const one = assessPageStructure({ ...base, blocks: [block('b', para(GIANT_CHARS + 100))] });
	assert.equal(one.signals.giant, 1);
	assert.deepEqual(one.faults, ['merged-paragraphs']);
	// A long caption or a preserved block is not prose: not counted.
	assert.equal(assessPageStructure({ ...base, blocks: [block('c', para(2700), { type: 'caption' })] }).signals.giant, undefined);
	assert.equal(assessPageStructure({ ...base, blocks: [block('d', para(2700), { translationMode: 'preserve' })] }).signals.giant, undefined);
});

test('a sideways table dropped whole makes the page low and names the fault', () => {
	const c = assessPageStructure({ ...base, blocks: [block('a', 'Some text.')], droppedChars: { 'rotated-table': 900 } });
	assert.equal(c.signals['rotated-table'], 1);
	assert.equal(c.level, 'low');
	assert.deepEqual(c.faults, ['rotated-table']);
	// Other drops (page furniture inside images, watermarks) are not this signal.
	assert.equal(assessPageStructure({ ...base, blocks: [], droppedChars: { 'inside-image': 900, watermark: 400 } }).level, 'high');
});

test('the page pipeline hands the dropped characters to the confidence', () => {
	// A table set sideways: tall narrow runs, read up the page.
	const items = Array.from({ length: 12 }, (_, k) => ({
		text: k === 0 ? 'Table 2 Outcomes by group' : `Row ${k} value ${k * 3} and ${k * 7}`,
		rect: [100 + 12 * k, 200, 108 + 12 * k, 420] as [number, number, number, number],
		fontSize: 8
	}));
	const r = structureSpanPage(
		{ items, pageWidth: 612, pageHeight: 792 },
		{ pageIndex: 0, includeReferences: false, referencesAlreadyStarted: false, bodyFontSize: 10, refine: 'off' }
	);
	if (r.drops.some(d => d.reason === 'rotated-table')) {
		assert.equal(r.confidence.signals['rotated-table'], 1);
		assert.ok(r.confidence.faults.includes('rotated-table'));
	} else {
		assert.fail(`expected the sideways runs to be dropped as a rotated table, got ${JSON.stringify(r.drops.map(d => d.reason))}`);
	}
});
