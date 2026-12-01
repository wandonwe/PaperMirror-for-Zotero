import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectSubjects, compareEvidencePage } from '../../src/reader/evidenceLayout';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import type { SourceBlock } from '../../src/types/models';

const body: SourceBlock = { id:'b', pageIndex:0, order:0, type:'paragraph', sourceText:'A paragraph of text.', fontSize:10 };
test('table ownership outranks the paragraph rendering type', () => {
  const b = {...body, tableRow:0, tableCol:0, tableConfidence:'strong' as const};
  assert.equal(inspectSubjects([b],10)[0]!.selected,'table-cell');
});
test('weak competing caption evidence cannot mutate the input', () => {
  const b = {...body, sourceText:'Figure 1. A possible caption.'};
  const before = JSON.stringify(b);
  const s = inspectSubjects([b],10)[0]!;
  assert.ok(s.candidates.some(c => c.kind === 'caption'));
  assert.equal(s.ambiguous,true);
  assert.equal(JSON.stringify(b),before);
});
test('shadow path preserves baseline and caller input', () => {
  const page = {pageWidth:600,pageHeight:800,items:[{text:'A paragraph of text.',rect:[50,700,180,710] as [number,number,number,number],fontSize:10}]};
  const context = {pageIndex:0,includeReferences:true,referencesAlreadyStarted:false,bodyFontSize:10};
  const before = JSON.stringify(page);
  const result = compareEvidencePage(page,context);
  assert.deepEqual(result.baseline,structureSpanPage(page,context));
  assert.equal(JSON.stringify(page),before);
  assert.equal(result.report.sourceSpans,1);
});
