/**
 * TRACE P2 (A11) · caption labels set in spaced capitals ("F I G U R E 2",
 * "T A B L E 2", "TA B L E 1" — Wiley, JACC) are captions and table titles,
 * not body paragraphs; other spaced capitals are left alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSpacedLabel } from '../../src/reader/spanBlockBuilder';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import type { SpanItem } from '../../src/reader/spanBlockBuilder';

test('spaced FIGURE / TABLE labels close up; other spaced capitals do not', () => {
	assert.equal(closeSpacedLabel('F I G U R E 2 A Case of Anterior Ischemia'), 'FIGURE 2 A Case of Anterior Ischemia');
	assert.equal(closeSpacedLabel('T A B L E 2 The Influence of Adding CTP'), 'TABLE 2 The Influence of Adding CTP');
	assert.equal(closeSpacedLabel('TA B L E 1 Summary of essential PCCT data'), 'TABLE 1 Summary of essential PCCT data');
	for (const t of ['O B J E C T I V E S The aim', 'D I S C U S S I O N', 'J A C C 2013', 'Figure 2. As before']) assert.equal(closeSpacedLabel(t), t);
});

test('on a page, a spaced figure label line is a caption', () => {
	const item = (x1: number, x2: number, y: number, text: string, size = 9.5): SpanItem => ({ text, rect: [x1, y, x2, y + size], fontSize: size });
	const items: SpanItem[] = [];
	for (let i = 0; i < 20; i++) items.push(item(70, 520, 720 - i * 11.5, `body text line number ${i} of the running paragraph that fills the column.`));
	items.push(item(70, 400, 420, 'F I G U R E 2 A Case of Anterior Ischemia With Subendocardial Infarction', 8));
	const r = structureSpanPage(
		{ items, pageWidth: 595, pageHeight: 794 },
		{ pageIndex: 0, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 9.5 }
	);
	const label = r.blocks.find(b => b.sourceText.startsWith('F I G U R E'));
	assert.equal(label?.type, 'caption');
});
