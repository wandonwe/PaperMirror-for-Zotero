import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPageScene } from '../../src/reader/evidenceScene';
import type { SourceBlock } from '../../src/types/models';

const block = (id: string, type: SourceBlock['type'], text: string, column: number): SourceBlock =>
	({ id, type, sourceText:text, column, pageIndex:0, order:0 });
test('section and table relations stay distinct', () => {
	const h = block('h','heading','Results',0);
	const p = block('p','paragraph','Body',0);
	const q = block('q','paragraph','Other column',1);
	const t = {...block('t','paragraph','Data',0),tableId:'T'};
	const scene = buildPageScene([h,p,q,t],[],[]);
	assert.deepEqual(scene.edges.map(e=>[e.from,e.to,e.kind]),[
		['block:h','block:p','section-member'],['table:T','block:t','table-member']
	]);
});
test('caption links to a unique nearby image obstacle and abstains on ties', () => {
	const b = {...block('c','caption','Figure 1. Example',0),lineRectsPdf:[[10,100,100,110] as [number,number,number,number]]};
	const scene = buildPageScene([b],[[10,120,100,200]],[]);
	assert.equal(scene.edges[0]?.kind,'caption-candidate');
	const tied = buildPageScene([b],[[10,120,100,200],[10,10,100,90]],[]);
	assert.deepEqual(tied.ambiguousCaptions,['block:c']);
	assert.equal(tied.edges.length,0);
});
