import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvidenceOutput } from '../../src/reader/evidenceOutput';
import type { PageStructure } from '../../src/reader/pagePipeline';
import type { Resolution } from '../../src/reader/evidenceResolver';
const base: PageStructure = {sourceBlockCount:1,referencesStarted:false,blocks:[{id:'h',pageIndex:0,order:0,readingIndex:0,type:'paragraph',sourceText:'Heading',boundingBox:{x:10,y:10,width:80,height:10}}]};
const decision: Resolution = {blockId:'h',baseline:'paragraph',proposed:'heading',resolved:'heading',status:'accepted',reasons:['bounded-role-transition']};
test('experimental output changes only type, leaves baseline intact',()=>{
	const r=applyEvidenceOutput(base,[decision],0);
	assert.equal(r.fallback,false);
	assert.deepEqual(r.changedIds,['h']);
	assert.deepEqual(r.output.blocks,[{...base.blocks[0],type:'heading'}]);
	assert.equal(base.blocks[0]!.type,'paragraph');
});
test('protected, duplicate and missing decisions fail closed',()=>{
	const protectedPage={...base,blocks:[{...base.blocks[0]!,translationMode:'preserve' as const}]};
	assert.equal(applyEvidenceOutput(protectedPage,[decision],0).output,protectedPage);
	assert.equal(applyEvidenceOutput(base,[decision,decision],0).fallback,true);
	assert.equal(applyEvidenceOutput(base,[{...decision,blockId:'missing'}],0).fallback,true);
});
test('no accepted changes leaves original output untouched',()=>{
	assert.equal(applyEvidenceOutput(base,[{...decision,status:'deferred'}],0).output,base);
});
