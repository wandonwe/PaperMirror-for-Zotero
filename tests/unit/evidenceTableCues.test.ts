import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectTableCues} from '../../src/reader/evidenceTableCues';
import type {RawLine} from '../../src/reader/evidenceLines';
const lines:RawLine[]=Array.from({length:8},(_,i)=>{const row=i%4,x=i<4?20:200,y=700-row*14;return {atomIndices:[i],bounds:[x,y,x+60,y+10]};});
const regions=[{lineIndices:[0,1,2,3],bounds:[20,658,80,710] as const},{lineIndices:[4,5,6,7],bounds:[200,658,260,710] as const}];
test('repeated numeric neighbors flag a table label region',()=>{
 assert.deepEqual(detectTableCues(regions,lines,['Age','BMI','Risk','Sex','42','23.4','18 (20%)','12']),[{regionIndex:0,numericRows:4,totalRows:4}]);
});
test('parallel prose or isolated numeric rows do not establish a table cue',()=>{
 assert.deepEqual(detectTableCues(regions,lines,['Age','BMI','Risk','Sex','Ordinary text','Another line','42','More words']),[]);
});
