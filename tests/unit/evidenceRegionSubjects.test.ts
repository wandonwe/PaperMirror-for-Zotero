import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyRawRegions } from '../../src/reader/evidenceRegionSubjects';
import type { GeometryAtom } from '../../src/reader/evidenceGeometry';
const classify=(texts:string[],signals:string[]=[])=>{
 const atoms:GeometryAtom[]=texts.map((t,index)=>({index,rect:[20,700-index*14,200,710-index*14],characters:t.length,signals}));
 const lines=atoms.map(a=>({atomIndices:[a.index],bounds:a.rect}));
 return classifyRawRegions([{lineIndices:lines.map((_,i)=>i),bounds:[20,600,200,710]}],lines,atoms,texts)[0]!.role;
};
test('independent exact section labels include body-sized headings',()=>{
 assert.equal(classify(['Materials and','Methods:']),'section-heading');
 assert.equal(classify(['Results']),'section-heading');
 assert.equal(classify(['Results indicate increased noise.']),'unknown');
});
test('metadata and caption cues are separate from section headings',()=>{
 assert.equal(classify(['Jane A. Smith, MD']),'author-metadata');
 assert.equal(classify(['Figure 2. Example']),'caption-label');
 assert.equal(classify(['Table 2 shows results']),'unknown');
});
test('uncertain labels and margin or image text abstain',()=>{
 assert.equal(classify(['Noise in UHR']),'unknown');
 assert.equal(classify(['Methods'],['page-margin']),'unknown');
 assert.equal(classify(['Methods'],['inside-image-obstacle']),'unknown');
});
test('multiline prose is a candidate, not a guaranteed paragraph',()=>{
 const text=['The study examined several imaging protocols in a controlled setting.','The results were evaluated using independent measurements of image quality.','Further studies are required to establish the clinical significance of these findings.'];
 assert.equal(classify(text),'body-candidate');
 assert.equal(classify(text,['bold']),'unknown');
 assert.equal(classify(['Methods:',...text]),'unknown');
});
