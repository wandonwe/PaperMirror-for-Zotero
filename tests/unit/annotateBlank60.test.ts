/**
 * TRACE 6.0 (A3, external review 3.3) · every gold page started from the
 * pipeline's own pre-label, so an annotator could lean on the answer being
 * scored. `annotate --blank` starts a page empty instead: no blocks, no
 * regions, nothing set aside — every run unassigned — and marks it, so
 * `eval --agree` can measure how far the pre-label pulled the first annotation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankPage, prelabelPage } from '../../src/eval/prelabel';
import { validateGold } from '../../src/eval/gold';
import type { SourceBlock } from '../../src/types/models';

const runs = [
	{ text: 'Results', rect: [72, 700, 140, 712] },
	{ text: 'The first line of a paragraph.', rect: [72, 680, 300, 690] },
	{ text: 'Its second line.', rect: [72, 668, 200, 678] }
];
const blocks = [
	{ id: 'h', pageIndex: 0, order: 0, type: 'heading', sourceText: 'Results', sourceSpanIds: [0], lineRectsPdf: [runs[0]!.rect] },
	{
		id: 'p',
		pageIndex: 0,
		order: 1,
		type: 'paragraph',
		sourceText: 'The first line of a paragraph. Its second line.',
		sourceSpanIds: [1, 2],
		lineRectsPdf: [runs[1]!.rect, runs[2]!.rect]
	}
] as unknown as SourceBlock[];

test('a blank page carries nothing from the pipeline', () => {
	const g = blankPage('2699', 3, runs);
	assert.equal(g.start, 'blank');
	assert.equal(g.status, 'prelabel');
	assert.deepEqual([g.blocks, g.regions, g.ignore], [[], [], []]);
	// Well-formed; the only problem is the work left to do: every run is unassigned.
	assert.deepEqual(validateGold(g, runs), ['3 visible runs in no block or ignore entry (first: 0, 1, 2)']);
});

test('it refers to the same extraction as the pre-label would', () => {
	const pre = prelabelPage('2699', 3, runs, blocks);
	assert.ok(pre.blocks.length > 0, 'the pre-label does carry blocks');
	assert.equal(pre.start, undefined);
	assert.deepEqual(blankPage('2699', 3, runs).extraction, pre.extraction);
});

test('the retest sample spreads over documents instead of clustering in one', async () => {
	const { retestSample } = await import('../../src/eval/retest');
	// 16 documents × 8 pages, like the dev set.
	const pages = Array.from({ length: 16 }, (_, d) => Array.from({ length: 8 }, (_, p) => ({ doc: String(2600 + d * 50), page: p + 1 }))).flat();
	const pick = retestSample(pages, 15);
	assert.equal(pick.length, 15);
	const perDoc = new Map<string, number>();
	for (const p of pick) perDoc.set(p.doc, (perDoc.get(p.doc) ?? 0) + 1);
	assert.ok(Math.max(...perDoc.values()) <= 4, `at most 4 pages from one document: ${JSON.stringify([...perDoc])}`);
	assert.ok(perDoc.size >= 7, `pages from at least 7 documents (${perDoc.size})`);
	assert.deepEqual(retestSample(pages, 15), pick, 'reproducible');
});

test('two identical annotations agree completely, figure labels and sampled links included', async () => {
	const { goldAsBlocks, linksWithin, scoreLinks, scorePage, summarize } = await import('../../src/eval/score');
	const runs = Array.from({ length: 6 }, (_, i) => ({ text: `word ${i}`, rect: [70, 700 - i * 12, 300, 709 - i * 12] }));
	const page = (n: number, continues?: string) =>
		({
			schema: 'pm-gold/1',
			doc: 'd',
			page: n,
			extraction: { runs: 6, fingerprint: '' },
			status: 'corrected',
			blocks: [
				{ id: 'b1', type: 'paragraph', translate: true, spans: [0, 1], ...(continues ? { continues } : {}) },
				{ id: 'b2', type: 'figure-label', translate: true, spans: [2] },
				{ id: 'b3', type: 'paragraph', translate: true, spans: [3, 4, 5] }
			],
			regions: [],
			ignore: []
		}) as unknown as import('../../src/eval/gold').GoldPage;
	// p10 continues a block on p9, which is not in the retest sample.
	const sample = linksWithin([page(10, 'p9:b3')]);
	const blocks = goldAsBlocks(sample[0]!, runs);
	const s = summarize([scorePage(sample[0]!, runs, blocks)], scoreLinks(sample, new Map([[10, blocks]]), []));
	assert.equal(s.typeMacroF1, 1, 'figure labels survive the round trip');
	assert.equal(s.linkF1, 1, 'a link from outside the sample is not a miss');
	// A link inside the sample stays and is judged.
	const both = linksWithin([page(9), page(10, 'p9:b3')]);
	assert.equal(both[1]!.blocks[0]!.continues, 'p9:b3');
});
