import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inferRawGutters} from '../../src/reader/evidenceGutters';
import type {RawRegion} from '../../src/reader/evidenceRegions';
import type {RegionSubject} from '../../src/reader/evidenceRegionSubjects';
const regions:RawRegion[]=[[20,600,240,650],[270,600,490,650],[20,530,240,580],[270,530,490,580]].map((r,i)=>({lineIndices:[i],bounds:r as unknown as RawRegion['bounds']}));
const subjects:RegionSubject[]=regions.map((_,i)=>({regionIndex:i,role:'body-candidate',reasons:[]}));
test('repeated parallel prose supports a gutter',()=>{
 assert.deepEqual(inferRawGutters(regions,subjects,520),[{x:255,supportPairs:2,supportHeight:100}]);
});
test('table and unknown regions cannot supply positive evidence',()=>{
 assert.deepEqual(inferRawGutters(regions,subjects.map(s=>({...s,role:'table-candidate'})),520),[]);
});
test('isolated pair and single column abstain',()=>{
 assert.deepEqual(inferRawGutters(regions.slice(0,2),subjects.slice(0,2),520),[]);
 assert.deepEqual(inferRawGutters([regions[0]!,regions[2]!],[subjects[0]!,{...subjects[2]!,regionIndex:1}],520),[]);
});
