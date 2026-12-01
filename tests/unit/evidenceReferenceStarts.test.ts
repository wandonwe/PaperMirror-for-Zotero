import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectReferenceStarts} from '../../src/reader/evidenceReferenceStarts';
import type {RawLine} from '../../src/reader/evidenceLines';
const line=(i:number,x:number,y:number):RawLine=>({atomIndices:[i],bounds:[x,y,x+90,y+8]});
test('sequential author-shaped numbered references in separate local lanes',()=>{
 const lines=[line(0,20,100),line(1,20,70),line(2,150,100),line(3,150,70)];
 const texts=['8. Smith AB, et al.','9. Jones C, Example','20. Green D, Example','21. Brown E, Example'];
 assert.deepEqual(detectReferenceStarts(lines,texts).map(r=>r.number),[8,9,20,21]);
});
test('ordinary numbered prose and isolated author entries abstain',()=>{
 const lines=[line(0,20,100),line(1,20,70),line(2,150,100)];
 assert.deepEqual(detectReferenceStarts(lines,['1. Imaging was performed','2. Results were analyzed','3. Smith A, Example']),[]);
});
test('consecutive numbers on different lanes do not establish evidence',()=>{
 assert.deepEqual(detectReferenceStarts([line(0,20,100),line(1,150,70)],['1. Smith A, Example','2. Jones B, Example']),[]);
});
