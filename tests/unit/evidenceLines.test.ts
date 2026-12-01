import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectRawLines } from '../../src/reader/evidenceLines';
import type { GeometryAtom } from '../../src/reader/evidenceGeometry';
const a=(index:number,rect:GeometryAtom['rect']):GeometryAtom=>({index,rect,characters:5,signals:[]});
test('independent line detector joins nearby words and splits wide column gaps',()=>{
	const atoms=[a(3,[320,700,350,710]),a(1,[30,700,60,710]),a(2,[65,700,90,710]),a(4,[30,680,90,690])];
	assert.deepEqual(detectRawLines(atoms).lines.map(l=>l.atomIndices),[[1,2],[3],[4]]);
	assert.deepEqual(atoms.map(a=>a.index),[3,1,2,4]);
});
test('gutter splits nearby spans; invalid atoms explicitly excluded',()=>{
	const atoms=[a(0,[20,100,40,110]),a(1,[44,100,60,110]),a(2,[0,0,0,10])];
	const result=detectRawLines(atoms,[42]);
	assert.deepEqual(result.lines.map(l=>l.atomIndices),[[0],[1]]);
	assert.deepEqual(result.excluded,[2]);
});
test('fixed row anchor avoids transitive vertical merging',()=>{
	const atoms=[a(0,[10,100,30,110]),a(1,[32,97,50,107]),a(2,[52,94,70,104])];
	assert.deepEqual(detectRawLines(atoms).lines.map(l=>l.atomIndices),[[0,1],[2]]);
});
