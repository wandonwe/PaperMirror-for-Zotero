import {test} from 'node:test';
import assert from 'node:assert/strict';
import {orderRawRegions} from '../../src/reader/evidenceReadingOrder';
import type {RawRegion} from '../../src/reader/evidenceRegions';
const r=(i:number,bounds:RawRegion['bounds']):RawRegion=>({lineIndices:[i],bounds});
test('explicit gutter supports column-major order with spanning headings',()=>{
 const regions=[r(0,[20,730,500,750]),r(1,[300,680,500,710]),r(2,[20,660,220,710]),r(3,[20,620,220,640]),r(4,[20,580,500,600]),r(5,[300,520,500,560]),r(6,[20,520,220,560])];
 assert.deepEqual(orderRawRegions(regions,[260]).order,[0,2,3,1,4,6,5]);
});
test('possible columns without gutter abstain',()=>{
 const regions=[r(0,[20,600,220,700]),r(1,[300,600,500,700])];
 assert.equal(orderRawRegions(regions).status,'ambiguous');
});
test('overlapping spanning and column regions abstain',()=>{
 const regions=[r(0,[20,600,500,700]),r(1,[300,620,500,650])];
 assert.equal(orderRawRegions(regions,[260]).status,'ambiguous');
});
test('single column orders top down without losing any region',()=>{
 const regions=[r(0,[20,500,220,550]),r(1,[20,600,220,650])];
 assert.deepEqual(orderRawRegions(regions),{order:[1,0],status:'single-column-candidate',reasons:['no-parallel-regions']});
});
