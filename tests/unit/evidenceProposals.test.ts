import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectGeometry, auditGeometry } from '../../src/reader/evidenceGeometry';
import { proposeRawRoles, rawConsensus } from '../../src/reader/evidenceProposals';
import { inspectSubjects } from '../../src/reader/evidenceLayout';
import type { SpanPage } from '../../src/reader/pagePipeline';
import type { SourceBlock } from '../../src/types/models';

const page: SpanPage = { pageWidth: 600, pageHeight: 800, items: [
	{ text: 'Important heading', rect: [30,600,150,620], fontSize: 16, bold: true },
	{ text: 'Body text', rect: [30,500,120,510], fontSize: 10 }
] };
const block: SourceBlock = { id:'h', pageIndex:0, order:0, type:'paragraph', sourceText:'Important heading', fontSize:16, lineRectsPdf:[[30,600,150,620]] };
test('raw heading signal does not depend on legacy type', () => {
	const audit = auditGeometry(collectGeometry(page,10),[block]);
	const proposals = proposeRawRoles(audit);
	assert.equal(proposals[0]!.role,'heading');
	assert.equal(proposals[1]!.role,'unknown');
	const consensus = rawConsensus(audit,proposals);
	assert.equal(consensus[0]!.role,'heading');
	const subject = inspectSubjects([block],10,consensus)[0]!;
	assert.equal(subject.selected,'heading');
	assert.equal(subject.ambiguous,true);
	assert.equal(block.type,'paragraph');
});
test('ambiguous ownership cannot contribute to consensus', () => {
	const audit = auditGeometry(collectGeometry(page,10),[block,{...block,id:'other'}]);
	assert.deepEqual(rawConsensus(audit,proposeRawRoles(audit)),[]);
});

test('body-sized short or bold runs abstain; long plain runs remain weak paragraph proposals', () => {
	const atoms = collectGeometry({pageWidth:600,pageHeight:800,items:[
		{text:'Methods:',rect:[30,600,90,610],fontSize:10,bold:true},
		{text:'Short label',rect:[30,570,90,580],fontSize:10},
		{text:'A long ordinary text run '.repeat(5),rect:[30,540,400,550],fontSize:10}
	]},10);
	assert.deepEqual(proposeRawRoles(auditGeometry(atoms,[])).map(p=>p.role),['unknown','unknown','paragraph']);
});
