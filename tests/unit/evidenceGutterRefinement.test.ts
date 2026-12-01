import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectRawLines} from '../../src/reader/evidenceLines';
import {refineWithGutters} from '../../src/reader/evidenceGutterRefinement';
import type {GeometryAtom} from '../../src/reader/evidenceGeometry';
test('second pass splits a merged line at a gap but never splits a spanning atom',()=>{
 const atoms:GeometryAtom[]=[{index:0,rect:[20,100,90,110],characters:4,signals:[]},{index:1,rect:[100,100,180,110],characters:4,signals:[]},{index:2,rect:[20,130,180,140],characters:5,signals:[]}];
 const initial=detectRawLines(atoms);
 const r=refineWithGutters(atoms,initial,['left','right','title'],[95]);
 assert.equal(r.beforeCrossingLines,2);assert.equal(r.afterCrossingLines,1);
 assert.deepEqual(r.crossingAtoms,[2]);
 assert.deepEqual(r.refined.lines.flatMap(l=>l.atomIndices).sort((a,b)=>a-b),[0,1,2]);
 assert.equal(initial.lines.length,2);
});
