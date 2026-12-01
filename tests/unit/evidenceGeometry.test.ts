import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectGeometry, auditGeometry } from '../../src/reader/evidenceGeometry';
import type { SpanPage } from '../../src/reader/pagePipeline';
import type { SourceBlock } from '../../src/types/models';

const page: SpanPage = { pageWidth: 600, pageHeight: 800, origin: [10, 20], items: [
	{ text: 'Title', rect: [30, 780, 100, 795], fontSize: 16, bold: true },
	{ text: 'Body', rect: [30, 600, 100, 610], fontSize: 10 }
] };
test('raw signals are independent and copied in original PDF space', () => {
	const atoms = collectGeometry(page, 10);
	assert.ok(atoms[0]!.signals.includes('large-font'));
	assert.ok(atoms[0]!.signals.includes('page-margin'));
	assert.ok(atoms[1]!.signals.includes('body-font'));
	assert.notEqual(atoms[0]!.rect, page.items[0]!.rect);
});
test('coverage detects missing and competing ink ownership', () => {
	const b: SourceBlock = { id: 'b', pageIndex: 0, order: 0, type: 'paragraph', sourceText: 'Body', lineRectsPdf: [[30,600,100,610]] };
	const result = auditGeometry(collectGeometry(page,10), [b, {...b,id:'c'}]);
	assert.deepEqual(result.unowned,[0]);
	assert.deepEqual(result.multiplyOwned,[1]);
	assert.deepEqual(result.relations,[{from:'b',to:'c',kind:'precedes'}]);
});
