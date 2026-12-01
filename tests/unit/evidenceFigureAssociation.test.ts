import {test} from 'node:test';
import assert from 'node:assert/strict';
import {associateRawFigures} from '../../src/reader/evidenceFigureAssociation';
import type {RawRegion} from '../../src/reader/evidenceRegions';
import type {RegionSubject} from '../../src/reader/evidenceRegionSubjects';
const bounds=[20,100,200,112] as const;
const regions:RawRegion[]=[{lineIndices:[0],bounds}];
const lines=[{atomIndices:[0],bounds}];
const subjects:RegionSubject[]=[{regionIndex:0,role:'caption-label',reasons:[]}];
const image=[20,120,200,300] as const;
test('unique adjacent image obstacle is a tentative figure association',()=>{
 assert.deepEqual(associateRawFigures(regions,lines,subjects,['Figure 1. Example'],[image]),[{regionIndex:0,status:'linked',obstacleIndex:0}]);
});
test('missing and distant obstacles are explicit abstentions',()=>{
 assert.equal(associateRawFigures(regions,lines,subjects,['Figure 1. Example'],[])[0]!.status,'no-obstacle-evidence');
 assert.equal(associateRawFigures(regions,lines,subjects,['Figure 1. Example'],[[300,120,500,300]])[0]!.status,'no-nearby-obstacle');
});
test('near-tied image obstacles abstain and table captions are excluded',()=>{
 assert.equal(associateRawFigures(regions,lines,subjects,['Fig. 1. Example'],[image,[20,124,200,300]])[0]!.status,'ambiguous');
 assert.deepEqual(associateRawFigures(regions,lines,subjects,['Table 1. Example'],[image]),[]);
});
test('competing captions cannot both claim one image',()=>{
 const b=[20,308,200,320] as const;
 const rs=[...regions,{lineIndices:[1],bounds:b}];
 const ls=[...lines,{atomIndices:[1],bounds:b}];
 const ss:RegionSubject[]=[...subjects,{regionIndex:1,role:'caption-label',reasons:[]}];
 assert.deepEqual(associateRawFigures(rs,ls,ss,['Figure 1. A','Figure 2. B'],[image]).map(x=>x.status),['ambiguous','ambiguous']);
});
