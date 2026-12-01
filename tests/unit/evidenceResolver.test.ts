import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePageSubjects } from '../../src/reader/evidenceResolver';
import type { Subject } from '../../src/reader/evidenceLayout';
import type { GeometryAudit } from '../../src/reader/evidenceGeometry';
import type { SourceBlock } from '../../src/types/models';

const b: SourceBlock = { id: 'b', pageIndex: 0, order: 0, type: 'paragraph', sourceText: 'Short heading' };
const s: Subject = { blockId: 'b', selected: 'heading', ambiguous: false, candidates: [{ kind: 'heading', score: 8, reasons: ['raw-span-consensus'] }] };
const g: GeometryAudit = { atoms: [], unowned: [], multiplyOwned: [], relations: [], ownership: [{ index: 0, blockIds: ['b'] }] };
test('bounded heading proposal can be accepted without changing source', () => {
	const r = resolvePageSubjects([b], [s], g, [])[0]!;
	assert.equal(r.status, 'accepted');
	assert.equal(r.resolved, 'heading');
	assert.equal(b.type, 'paragraph');
});
test('formula and table semantics cannot be overridden', () => {
	for (const block of [{ ...b, formulaRuns: ['x²'] }, { ...b, tableRow: 0, tableCol: 0 }]) {
		assert.equal(resolvePageSubjects([block], [s], g, [])[0]!.status, 'protected');
	}
});
test('page IR violations, ambiguous votes and contested ownership abstain', () => {
	assert.equal(resolvePageSubjects([b], [s], g, [{ invariant: 'unique-id', detail: 'duplicate' }])[0]!.status, 'deferred');
	assert.equal(resolvePageSubjects([b], [{ ...s, ambiguous: true }], g, [])[0]!.status, 'deferred');
	assert.equal(resolvePageSubjects([b], [s], { ...g, ownership: [{ index: 0, blockIds: ['b','other'] }] }, [])[0]!.status, 'deferred');
});
