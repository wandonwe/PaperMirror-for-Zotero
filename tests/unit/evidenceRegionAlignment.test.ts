import {test} from 'node:test';
import assert from 'node:assert/strict';
import {alignRawRegions} from '../../src/reader/evidenceRegionAlignment';
import type {GeometryAudit} from '../../src/reader/evidenceGeometry';
const bounds=[0,0,10,10] as const;
const lines=[{atomIndices:[0,1],bounds},{atomIndices:[2],bounds},{atomIndices:[3],bounds},{atomIndices:[4],bounds}];
const regions=[{lineIndices:[0],bounds},{lineIndices:[1],bounds},{lineIndices:[2],bounds},{lineIndices:[3],bounds}];
test('alignment distinguishes multiple owners, unmapped and contested ink',()=>{
 const geometry:GeometryAudit={atoms:[],ownership:[{index:0,blockIds:['a']},{index:1,blockIds:['b']},{index:2,blockIds:[]},{index:3,blockIds:['a','b']},{index:4,blockIds:['a']}],unowned:[2],multiplyOwned:[3],relations:[]};
 const result=alignRawRegions(regions,lines,geometry);
 assert.deepEqual(result.map(r=>r.status),['multiple-owners','unmapped','contested','single-owner']);
 assert.deepEqual(result[0]!.owners,[{blockId:'a',atoms:1},{blockId:'b',atoms:1}]);
 for(const r of result)assert.equal(r.atomCount,r.unowned+r.contested+r.owners.reduce((n,o)=>n+o.atoms,0));
});
test('missing ownership records remain explicit partial evidence',()=>{
 const geometry:GeometryAudit={atoms:[],ownership:[{index:0,blockIds:['a']}],unowned:[],multiplyOwned:[],relations:[]};
 const r=alignRawRegions(regions.slice(0,1),lines,geometry)[0]!;
 assert.equal(r.status,'partial');assert.equal(r.unowned,1);
});
