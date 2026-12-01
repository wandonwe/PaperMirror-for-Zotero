import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectSpanningConflicts} from '../../src/reader/evidenceSpanningConflicts';
import type {RawLine} from '../../src/reader/evidenceLines';
import type {RawRegion} from '../../src/reader/evidenceRegions';
const run=(boxes:RawLine['bounds'][])=>{
 const lines=boxes.map((bounds,i)=>({bounds,atomIndices:[i]}));
 const regions:RawRegion[]=[{lineIndices:[0,1],bounds:[20,100,300,180]},{lineIndices:[2],bounds:boxes[2]!}];
 return inspectSpanningConflicts(regions,lines,[],[150]);
};
test('envelope overlap without ink or crossing line remains diagnostic',()=>{
 assert.equal(run([[20,160,100,180],[200,100,300,120],[200,130,300,150]])[0]!.kind,'bounding-box-only');
});
test('crossing line and true ink overlap are distinguished',()=>{
 assert.equal(run([[20,160,300,180],[20,100,100,120],[310,165,350,175]])[0]!.kind,'crossing-line');
 assert.equal(run([[20,160,300,180],[20,100,100,120],[200,165,250,175]])[0]!.kind,'ink-overlap');
});
