import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditGutterSupport} from '../../src/reader/evidenceGutterSupportAudit';
import type {RawLine} from '../../src/reader/evidenceLines';
test('crossing bibliography, numeric cells and captions are explicit diagnostic cues',()=>{
 const texts=['Smith A, et al.','0.64 (0.57, 0.71)','Table 6: Example','Ordinary prose','Outside'];
 const lines:RawLine[]=texts.map((_,i)=>({atomIndices:[i],bounds:[20,100-i*12,i===4?40:180,110-i*12]}));
 assert.deepEqual(auditGutterSupport([{x:100,supportPairs:2,supportHeight:48}],lines,texts),[{x:100,crossingLineCount:4,crossingReferenceLikeCount:1,crossingNumericCount:1,crossingCaptionCount:1,crossingOtherCount:1}]);
});
