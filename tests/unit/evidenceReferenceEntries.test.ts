import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupReferenceEntries} from '../../src/reader/evidenceReferenceEntries';
import type {RawLine} from '../../src/reader/evidenceLines';
const line=(i:number,x:number,y:number,w=90):RawLine=>({atomIndices:[i],bounds:[x,y,x+w,y+8]});
const starts=[{lineIndex:0,number:8,supportingLineIndices:[3]},{lineIndex:3,number:9,supportingLineIndices:[0]}];
test('bounded continuation stays in its lane; last entry abstains',()=>{
 const lines=[line(0,20,100),line(1,20,88),line(2,150,88),line(3,20,76)];
 assert.deepEqual(groupReferenceEntries(lines,starts,['8. Smith A','Journal 2020','Other column','9. Jones B']),[{number:8,startLineIndex:0,lineIndices:[0,1],nextStartLineIndex:3}]);
});
test('unrecognized numbered start blocks ownership',()=>{
 assert.deepEqual(groupReferenceEntries([line(0,20,100),line(1,20,88),line(2,150,88),line(3,20,76)],starts,['8. Smith A','42. Unknown author','Other','9. Jones B']),[]);
});
test('vertical discontinuity abstains',()=>{
 assert.deepEqual(groupReferenceEntries([line(0,20,100),line(1,20,60),line(2,150,60),line(3,20,48)],starts,['8. Smith A','Unrelated','Other','9. Jones B']),[]);
});
