/**
 * TRACE P2 (A10) · the entries of an abbreviation list (3276 p7, 3278 p1) or
 * an index (3200, 3225) already own one region each so they are not welded
 * into one paragraph; they are now typed as list items, not paragraphs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import type { SpanItem } from '../../src/reader/spanBlockBuilder';

const item = (x1: number, x2: number, y: number, text: string, size = 9, bold = false): SpanItem => ({
	text,
	rect: [x1, y, x2, y + size],
	fontSize: size,
	...(bold ? { bold: true } : {})
});

test('abbreviation entries are list items', () => {
	const items: SpanItem[] = [];
	const words = [
		'spectral',
		'imaging',
		'improves',
		'plaque',
		'characterisation',
		'beyond',
		'conventional',
		'attenuation',
		'measurements',
		'in',
		'carotid',
		'arteries'
	];
	for (let i = 0; i < 20; i++) {
		items.push(item(56, 290, 720 - i * 11, `${i ? '' : 'The body text '}${words.slice(i % 6, i % 6 + 6).join(' ')} and the`.trim()));
	}
	items.push(item(56, 130, 480, 'Abbreviations', 9, true));
	const entries = [
		'CI Confidence interval',
		'CT Computed tomography',
		'CTA CT angiography',
		'IPH Intraplaque haemorrhage',
		'PCCT Photon counting CT',
		'ROI Region of interest'
	];
	// A term and its expansion are two runs on one row, the expansion in a column of its own.
	entries.forEach((t, i) => {
		const [term, ...rest] = t.split(' ');
		items.push(item(56, 56 + term!.length * 4.4, 468 - i * 9, term!, 7), item(92, 92 + rest.join(' ').length * 3.6, 468 - i * 9, rest.join(' '), 7));
	});
	const r = structureSpanPage(
		{ items, pageWidth: 595, pageHeight: 794 },
		{ pageIndex: 6, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 9 }
	);
	const found = entries.map(t => r.blocks.find(b => b.sourceText === t));
	assert.ok(found.every(Boolean), 'one block per entry');
	assert.deepEqual(found.map(b => b!.type), entries.map(() => 'list'));
	assert.ok(found.every(b => b!.sourceRegion?.kind === 'list-entry'));
	assert.equal(r.blocks.find(b => b.sourceText.startsWith('The body text'))?.type, 'paragraph');
});
