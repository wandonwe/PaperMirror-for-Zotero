import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refineDeferred } from '../../src/reader/evidenceRefinement';
import type { SourceBlock } from '../../src/types/models';
import type { Subject } from '../../src/reader/evidenceTypes';
import type { Resolution } from '../../src/reader/evidenceResolver';
import type { GeometryAudit } from '../../src/reader/evidenceGeometry';
const b = (id:string,y:number):SourceBlock => ({id,pageIndex:0,order:0,type:'paragraph',sourceText:'Short text',column:0,boundingBox:{x:10,y,width:100,height:10},lineRectsPdf:[[10,10,110,20]]});
const s:Subject = {blockId:'h',selected:'heading',ambiguous:true,candidates:[]};
const r:Resolution = {blockId:'h',baseline:'paragraph',proposed:'heading',resolved:'paragraph',status:'deferred',reasons:['ambiguous-candidates']};
const g:GeometryAudit = {atoms:[],ownership:[],unowned:[],multiplyOwned:[],relations:[]};
test('section spacing supports but does not apply a deferred proposal',()=>{
	const blocks=[b('p',10),b('h',32),b('n',49)];
	assert.equal(refineDeferred(blocks,[s],[r],g,10)[0]?.status,'supported');
	assert.equal(blocks[1]!.type,'paragraph');
});
test('overlap contradicts proposal; column transition abstains',()=>{
	assert.equal(refineDeferred([b('p',10),b('h',32),b('n',39)],[s],[r],g,10)[0]?.status,'contradicted');
	assert.equal(refineDeferred([b('p',10),b('h',32),{...b('n',49),column:1}],[s],[r],g,10)[0]?.status,'insufficient');
});
