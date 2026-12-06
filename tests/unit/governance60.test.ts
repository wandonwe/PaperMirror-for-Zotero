/**
 * TRACE 6.0 (A3, external review 3.5–3.7) · evaluation data governance:
 * - a rule change must act on several papers (SPEC.md §8), and the corpus
 *   diff and `eval --vs` say on how many;
 * - scores by publisher (or another manifest tag), without showing one
 *   validation paper's score through a group of one;
 * - the blind set is now the validation set; the old name still works.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { directionByDocument, docSupport, groupByTag, manifestTags } from '../../src/eval/governance';
import type { DocScore } from '../../src/eval/bootstrap';
import type { PageScore } from '../../src/eval/score';

test('document support: three papers, or a stated reason', () => {
	assert.equal(docSupport(new Map()).line, 'document support: no change');
	const one = docSupport(new Map([['2699', 4], ['3276', 0]]));
	assert.equal(one.docs, 1);
	assert.equal(one.ok, false);
	assert.match(one.line, /4 pages in 1 document — under 3/);
	const three = docSupport(new Map([['a', 1], ['b', 2], ['c', 1]]));
	assert.deepEqual([three.docs, three.pages, three.ok], [3, 4, true]);
	assert.equal(three.line, 'document support: 4 pages in 3 documents');
});

/** A page whose only score is block matches: `matched` of 10 gold blocks. */
const page = (matched: number): PageScore => ({
	doc: 'x',
	page: 1,
	blocks: { gold: 10, pred: 10, matched, exact: matched },
	boundary: { tp: 0, fp: 0, fn: 0 },
	types: {},
	order: { concordant: 0, discordant: 0 },
	translate: { agree: 0, total: 0 },
	tables: { gold: 0, pred: 0, matched: 0, iouSum: 0 },
	ownership: { chars: 0, correct: 0 },
	conservation: { contentChars: 0, lostChars: 0, noiseChars: 0 },
	matches: {},
	charBlocks: { gold: 0, pred: 0, matchedGold: 0, matchedPred: 0 },
	boundaryKept: { tp: 0, fp: 0, fn: 0 },
	proseOrder: { concordant: 0, discordant: 0 },
	tableOrder: { concordant: 0, discordant: 0 },
	typesAll: {},
	predOnly: {},
	contamination: { chars: 0, mixed: 0 }
});
const doc = (name: string, matched: number): DocScore => ({ doc: name, pages: [page(matched)], links: { tp: 0, fp: 0, fn: 0 } });

test('a paired run says on how many documents a metric moved', () => {
	const after = [doc('a', 9), doc('b', 5), doc('c', 7), doc('d', 7)];
	const before = [doc('a', 7), doc('b', 6), doc('c', 7), doc('d', 4)];
	assert.deepEqual(directionByDocument(after, before, 'blockF1'), { better: 2, worse: 1, same: 1 });
	assert.deepEqual(directionByDocument(after, before, 'blockF1', true), { better: 1, worse: 2, same: 1 });
});

test('groups by tag; on the validation set small groups are pooled or withheld', () => {
	const docs = ['a1', 'a2', 'a3', 'b1', 'c1', 'd1'].map(n => doc(n, 8));
	const tag = (d: string) => ({ a: 'acc', b: 'aha', c: 'rsna', d: 'wiley' })[d[0] as 'a'];
	const open = groupByTag(docs, tag);
	assert.deepEqual(open.groups.map(g => [g.label, g.docs]), [['acc', 3], ['aha', 1], ['rsna', 1], ['wiley', 1]]);
	const guarded = groupByTag(docs, tag, 3);
	assert.deepEqual(guarded.groups.map(g => [g.label, g.docs]), [['acc', 3], ['other (aha, rsna, wiley)', 3]]);
	assert.equal(guarded.withheld, 0);
	const tooFew = groupByTag(docs.slice(0, 5), tag, 3);
	assert.deepEqual(tooFew.groups.map(g => g.label), ['acc']);
	assert.equal(tooFew.withheld, 2, 'two papers in groups of one are not shown even pooled');
});

test('the manifest names the validation set; every document has a publisher tag', () => {
	const m = JSON.parse(readFileSync(join(process.cwd(), 'docs/eval/sample-v1.json'), 'utf8'));
	assert.equal(m.blind, undefined);
	assert.equal(m.validation.length, 24);
	assert.equal(m.coverage.validation.pages, 177);
	const tags = manifestTags(m, 'publisher');
	assert.equal(tags.size, 40);
	assert.equal(tags.get('2609'), 'acc');
});
