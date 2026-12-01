import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectRawRegions } from '../../src/reader/evidenceRegions';
import type { RawLine } from '../../src/reader/evidenceLines';
const line=(i:number,bounds:RawLine['bounds']):RawLine=>({atomIndices:[i],bounds});
test('parallel columns form separate regions',()=>{
 const lines=[line(0,[20,700,200,710]),line(1,[320,700,500,710]),line(2,[20,686,200,696]),line(3,[320,686,500,696])];
 assert.deepEqual(detectRawRegions(lines).map(r=>r.lineIndices),[[0,2],[1,3]]);
});
test('large gaps and height changes break regions',()=>{
 const lines=[line(0,[20,700,200,720]),line(1,[20,686,200,696]),line(2,[20,650,200,660])];
 assert.deepEqual(detectRawRegions(lines).map(r=>r.lineIndices),[[0],[1],[2]]);
});
test('ambiguous competing neighbors abstain',()=>{
 const lines=[line(0,[20,700,200,710]),line(1,[20,686,190,696]),line(2,[22,686,200,696])];
 assert.deepEqual(detectRawRegions(lines).map(r=>r.lineIndices),[[0],[1],[2]]);
});
test('gutter prevents spanning-region merges',()=>{
 const lines=[line(0,[20,700,200,710]),line(1,[20,686,200,696])];
 assert.deepEqual(detectRawRegions(lines,[100]).map(r=>r.lineIndices),[[0],[1]]);
});
