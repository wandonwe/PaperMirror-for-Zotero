/**
 * TRACE 6.0 (A2) · scorer corrections from the external review (3.1–3.6).
 * Each test builds a small page by hand and shows the fault the original
 * metric could not see; the original metrics are kept beside the new ones.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GoldPage } from '../../src/eval/gold';
import { scoreLinks, scorePage, summarize } from '../../src/eval/score';
import { bootstrap, seeded, type DocScore } from '../../src/eval/bootstrap';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
const runs = (n: number) => Array.from({ length: n }, () => ({ text: 'word' }));
const page = (
	blocks: GoldPage['blocks'],
	extra: Partial<GoldPage> = {},
	p = 1
): GoldPage => ({
	schema: 'papermirror.gold/1',
	doc: 'd',
	page: p,
	extraction: { runs: 0, fingerprint: '' },
	status: 'corrected',
	blocks,
	regions: [],
	ignore: [],
	...extra
} as GoldPage);
const pred = (
	id: string,
	spans: number[],
	extra: Partial<SourceBlock> = {}
): SourceBlock => ({ id, pageIndex: 0, order: 0, type: 'paragraph', sourceText: '', sourceSpanIds: spans, ...extra } as SourceBlock);

test('a dropped run at a block edge is not a correct cut (boundary over kept runs)', () => {
	const g = page([{ id: 'b1', type: 'paragraph', spans: [0, 1], translate: true }, { id: 'b2', type: 'paragraph', spans: [2, 3], translate: true }]);
	// Run 1 (the end of b1) is dropped; the plugin also merges what is left.
	const s = summarize([scorePage(g, runs(4), [pred('p', [0, 2, 3])])]);
	assert.equal(s.boundaryF1, 2 / 3, 'the original counts the dropped run as the cut');
	assert.equal(s.boundaryKeptF1, 0, 'over kept runs the merge is a miss');
	assert.ok(s.lostCharRate > 0);
});

test('table cells no longer decide reading order: prose τ apart from table τ', () => {
	// Ten table cells in order, then three paragraphs read backwards.
	const cells = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, type: 'table' as const, spans: [i], translate: false }));
	const paras = [10, 11, 12].map(i => ({ id: `p${i}`, type: 'paragraph' as const, spans: [i], translate: true }));
	const g = page([...cells, ...paras]);
	const blocks = [...cells.map(c => pred(c.id, c.spans, { tableId: 't' })), ...[12, 11, 10].map(i => pred(`p${i}`, [i]))];
	const s = summarize([scorePage(g, runs(13), blocks)]);
	assert.ok(s.kendallTau > 0.6, `pooled τ looks fine: ${s.kendallTau}`);
	assert.equal(s.proseTau, -1);
	assert.equal(s.tableTau, 1);
});

test('blocks weighted by characters: a long paragraph outweighs short cells', () => {
	const g = page([
		{ id: 'long', type: 'paragraph', spans: [0, 1, 2, 3, 4, 5, 6, 7], translate: true },
		...[8, 9, 10].map(i => ({ id: `c${i}`, type: 'table' as const, spans: [i], translate: false }))
	]);
	// The paragraph is right; three one-word cells are merged into one block.
	const s = summarize([scorePage(g, runs(11), [pred('long', [0, 1, 2, 3, 4, 5, 6, 7]), pred('cells', [8, 9, 10], { tableId: 't' })])]);
	assert.ok(Math.abs(s.blockF1 - 1 / 3) < 1e-9, `by count: ${s.blockF1}`);
	assert.ok(Math.abs(s.blockF1Chars - 32 / 44) < 1e-9, `by characters: ${s.blockF1Chars}`);
});

test('type F1 over all gold blocks: a type never matched still counts', () => {
	const g = page([
		{ id: 'h', type: 'heading', spans: [0], translate: true },
		{ id: 'p', type: 'paragraph', spans: [1], translate: true },
		{ id: 'f', type: 'figure-label', spans: [2], translate: true }
	]);
	// The figure label is lost entirely: the original drops the class from the average.
	const s = summarize([scorePage(g, runs(3), [pred('h', [0], { type: 'heading' }), pred('p', [1])])]);
	assert.equal(s.typeMacroF1, 1, 'matched blocks only: perfect');
	assert.ok(Math.abs(s.typeMacroF1All - 2 / 3) < 1e-9, `all gold blocks: ${s.typeMacroF1All}`);
});

test('a false table lowers table precision and F1, not recall', () => {
	const box: Rect = [0, 0, 100, 100];
	const g = page([{ id: 'c', type: 'table', spans: [0], translate: false, region: 't1' }, { id: 'p', type: 'paragraph', spans: [1], translate: true }], {
		regions: [{ id: 't1', kind: 'table', bbox: box }]
	});
	const blocks = [pred('c', [0], { tableId: 'a', lineRectsPdf: [box] }), pred('p', [1], { tableId: 'b', lineRectsPdf: [[300, 300, 400, 400]] })];
	const s = summarize([scorePage(g, runs(2), blocks)]);
	assert.equal(s.tableRecall, 1);
	assert.equal(s.tablePrecision, 0.5);
	assert.ok(Math.abs(s.tableF1 - 2 / 3) < 1e-9);
});

test('links held only by merging are counted apart; links to pages not annotated are reported as not judged', () => {
	const g = page([
		{ id: 'b1', type: 'paragraph', spans: [0], translate: true },
		{ id: 'b2', type: 'paragraph', spans: [1], translate: true, continues: 'b1' }
	]);
	const merged = pred('m', [0, 1]);
	const l = scoreLinks([g], new Map([[1, [merged]]]), [['m', 'elsewhere']]);
	assert.equal(l.tp, 1);
	assert.equal(l.merged, 1);
	assert.equal(l.unjudged, 1);
});

test('document bootstrap: seeded, and a configuration against itself differs by nothing', () => {
	assert.equal(seeded(60)(), seeded(60)());
	const g = page([{ id: 'b1', type: 'paragraph', spans: [0, 1], translate: true }, { id: 'b2', type: 'paragraph', spans: [2, 3], translate: true }]);
	const docs: DocScore[] = ['x', 'y', 'z'].map(doc => ({
		doc,
		pages: [scorePage({ ...g, doc }, runs(4), [pred('a', [0, 1]), pred('b', [2, 3])])],
		links: { tp: 1, fp: 0, fn: 0 }
	}));
	const ci = bootstrap(docs, ['blockF1'], { draws: 200 });
	assert.deepEqual(ci.blockF1, [1, 1]);
	assert.deepEqual(bootstrap(docs, ['blockF1'], { b: docs, draws: 200 }).blockF1, [0, 0]);
});
