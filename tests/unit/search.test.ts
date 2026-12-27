/** DuoLeaf 0.2: finding words in a paper and in its translation, from the text in memory. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, PaperSearch, type SearchBlock } from '../../src/web/search';

const block = (id: string, source: string, translation?: string, fraction = 0.5): SearchBlock => ({
	id,
	fraction,
	source,
	...(translation ? { translation } : {})
});
const pages: SearchBlock[][] = [
	[block(
		'a',
		'Motion artifacts limit coronary CT angiography.',
		'\u8fd0\u52a8\u4f2a\u5f71\u9650\u5236\u51a0\u72b6\u52a8\u8109 CT \u8840\u7ba1\u9020\u5f71\u3002'
	)],
	[block('b', 'Patients were scanned at 70 keV\u201390 keV with the Fleischner criteria.')],
	[],
	[block('c', 'The o\uFB03ce of Dr. M\u00FCller read each image; artifacts of motion were rare.', undefined, 0.25), block('d', 'Nothing here.')]
];
const found = (q: string) => new PaperSearch().run(q, pages);
const shown = (h: { snippet: string; marks: [number, number][] }) => h.marks.map(([at, n]) => h.snippet.slice(at, at + n));

test('an English word is found on pages far apart, a Chinese one in the translation, each with its place', () => {
	const en = found('fleischner');
	assert.equal(en.total, 1);
	assert.deepEqual([en.hits[0]!.page, en.hits[0]!.blockId, en.hits[0]!.inTranslation], [2, 'b', false]);
	assert.deepEqual(shown(en.hits[0]!), ['Fleischner']);
	const zh = found('\u4f2a\u5f71');
	assert.deepEqual(zh.hits.map(h => [h.page, h.inTranslation]), [[1, true]]);
	assert.deepEqual(shown(zh.hits[0]!), ['\u4f2a\u5f71']);
	assert.equal(found('nothing').hits[0]!.page, 4);
});

test('what stands in both languages is said once, in the one being read', () => {
	const hits = found('CT').hits;
	assert.deepEqual(hits.map(h => [h.blockId, h.inTranslation]), [['a', true]]);
});

test('case, accents, ligatures, dashes and the spaces beside Chinese do not matter', () => {
	assert.equal(found('MULLER').total, 1);
	assert.deepEqual(shown(found('office').hits[0]!), ['o\uFB03ce']);
	assert.equal(found('70 kev-90 kev').total, 1);
	assert.equal(found('\u51a0\u72b6\u52a8\u8109ct\u8840\u7ba1').total, 1);
	assert.equal(found('\u51a0\u72b6\u52a8\u8109  CT').total, 1);
	assert.equal(fold('A \u00AD\u200B B').text, 'a b');
});

test('words that nowhere stand together are looked for in one paragraph', () => {
	const hits = found('motion artifacts').hits;
	assert.deepEqual(hits.map(h => h.blockId), ['a'], 'together first');
	assert.deepEqual(found('artifacts office').hits.map(h => h.blockId), ['c']);
	assert.equal(found('artifacts fleischner').total, 0);
});

test('one Latin letter is no search; one Chinese character is', () => {
	assert.equal(found('c').total, 0);
	assert.equal(found('  ').total, 0);
	assert.equal(found('\u5f71').total, 1);
});

test('a long paper: every place is counted, the first ones are given, the snippet is short and whole', () => {
	const long = Array.from({ length: 300 }, (_, i) => [block(`p${i}`, `${'word '.repeat(80)}needle${' more'.repeat(80)}`)]);
	const search = new PaperSearch(), started = performance.now(), r = search.run('needle', long, 100);
	assert.equal(r.total, 300);
	assert.equal(r.hits.length, 100);
	assert.ok(r.hits[0]!.snippet.length < 170 && r.hits[0]!.snippet.startsWith('\u2026word') && r.hits[0]!.snippet.endsWith('more\u2026'), r.hits[0]!.snippet);
	assert.deepEqual(shown(r.hits[0]!), ['needle']);
	search.run('needl', long);
	assert.ok(performance.now() - started < 2000);
});
