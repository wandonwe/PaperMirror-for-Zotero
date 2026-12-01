import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localizeGutters} from '../../src/reader/evidenceLocalGutters';
import type {RawRegion} from '../../src/reader/evidenceRegions';
import type {RegionSubject} from '../../src/reader/evidenceRegionSubjects';
import type {RawLine} from '../../src/reader/evidenceLines';
const regions:RawRegion[]=[[20,600,240,650],[270,600,490,650],[20,530,240,580],[270,530,490,580]].map((r,i)=>({lineIndices:[i],bounds:r as unknown as RawRegion['bounds']}));
const subjects:RegionSubject[]=regions.map((_,i)=>({regionIndex:i,role:'body-candidate',reasons:[]}));
const gutters=[{x:255,supportPairs:2,supportHeight:100}];
test('local support does not fill an unsupported vertical gap',()=>{
 assert.deepEqual(localizeGutters(gutters,regions,[],subjects,520).map(g=>[g.low,g.high]),[[530,580],[600,650]]);
});
test('crossing line vetoes only its vertical interval',()=>{
 const lines:RawLine[]=[{atomIndices:[4],bounds:[20,620,490,630]}];
 assert.deepEqual(localizeGutters(gutters,regions,lines,subjects,520).map(g=>[g.low,g.high]),[[530,580],[600,620],[630,650]]);
});
test('non-prose regions cannot supply local gutter support',()=>{
 assert.deepEqual(localizeGutters(gutters,regions,[],subjects.map(s=>({...s,role:'table-candidate'})),520),[]);
});
