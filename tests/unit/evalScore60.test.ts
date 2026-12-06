/**
 * TRACE P1.1/P1.2 · gold format and scorer. The sample gold pages must
 * validate against their extraction; a prediction equal to the gold scores
 * perfectly; and every injected fault (wrong order, a split, a merge, lost
 * text, a wrong type, a missing link, a shifted table) is reported by the
 * metric meant to catch it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractionFingerprint, validateGold, type GoldPage } from '../../src/eval/gold';
import { scoreLinks, scorePage, summarize } from '../../src/eval/score';
import { prelabelPage } from '../../src/eval/prelabel';
import { structureSpanPage, type SpanPage } from '../../src/reader/pagePipeline';
import type { SourceBlock } from '../../src/types/models';

const dir = join(process.cwd(), 'tests/fixtures/eval');
const layout = join(process.cwd(), 'tests/fixtures/layout');
const samples = readdirSync(dir).filter(f => f.endsWith('.gold.json')).sort();
const gold = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as GoldPage;
const runsOf = (g: GoldPage) => (JSON.parse(readFileSync(join(layout, `${g.doc}-p${g.page}.spans.json`), 'utf8')) as SpanPage).items;
type Rect = [number, number, number, number];

/** The gold page as if the pipeline had produced it exactly. */
function asPrediction(g: GoldPage, runs: ReturnType<typeof runsOf>): SourceBlock[] {
	const tableOf = new Map(g.regions.filter(r => r.kind === 'table').map(r => [r.id, r]));
	return g.blocks.map((b, i) => ({
		id: `pred-p${g.page}-${b.id}`,
		pageIndex: g.page - 1,
		order: i,
		type: b.type === 'caption' || b.type === 'paragraph' || b.type === 'heading' || b.type === 'title' || b.type === 'list' ? b.type : 'paragraph',
		sourceText: '',
		sourceSpanIds: [...b.spans],
		lineRectsPdf: b.region && tableOf.has(b.region) ? [tableOf.get(b.region)!.bbox] : b.spans.map(s => [...runs[s]!.rect] as Rect),
		...(b.type === 'reference' ? { isReference: true } : {}),
		...(b.type === 'formula' ? { translationMode: 'preserve' as const, preserveReason: 'display-formula' } : {}),
		...(b.type === 'table' ? { tableId: b.region ?? 'x' } : {}),
		...(b.type === 'other' ? { type: 'unknown' as const } : {}),
		...(!b.translate && b.type !== 'formula' ? { translationMode: 'preserve' as const, preserveReason: 'data' } : {})
	}));
}

test('the sample gold pages are valid for their extraction', () => {
	assert.equal(samples.length, 3);
	for (const f of samples) {
		const g = gold(f);
		assert.deepEqual(validateGold(g, runsOf(g)), [], f);
		assert.equal(g.extraction.fingerprint, extractionFingerprint(runsOf(g)));
	}
});

test('the validator rejects a run claimed twice, a missing run, a bad link and a changed extraction', () => {
	const g = gold('chen2023-p3.gold.json');
	const runs = runsOf(g);
	const twice = structuredClone(g);
	twice.blocks[1]!.spans.push(twice.blocks[0]!.spans[0]!);
	assert.ok(validateGold(twice, runs).some(e => /in both/.test(e)));
	const missing = structuredClone(g);
	missing.blocks[1]!.spans.pop();
	assert.ok(validateGold(missing, runs).some(e => /visible runs in no block/.test(e)));
	const link = structuredClone(g);
	link.blocks[1]!.continues = 'b99';
	assert.ok(validateGold(link, runs).some(e => /continues unknown/.test(e)));
	const later = structuredClone(g);
	later.blocks[1]!.continues = 'p9:b1';
	assert.ok(validateGold(later, runs).some(e => /later page/.test(e)));
	const moved = runs.map((r, i) => (i === 3 ? { ...r, rect: [r.rect[0] + 5, r.rect[1], r.rect[2] + 5, r.rect[3]] as Rect } : r));
	assert.ok(validateGold(g, moved).some(e => /extraction changed/.test(e)));
	assert.ok(validateGold({ ...g, schema: 'x' }).length);
});

test('a prediction equal to the gold scores perfectly', () => {
	const pages = samples.map(gold);
	const scores = pages.map(g => scorePage(g, runsOf(g), asPrediction(g, runsOf(g))));
	const chen = pages.filter(g => g.doc === 'chen2023');
	const links = scoreLinks(chen, new Map(chen.map(g => [g.page, asPrediction(g, runsOf(g))])), [['pred-p3-b2', 'pred-p3-b3']]);
	const s = summarize(scores, links);
	for (const [k, v] of Object.entries(s)) {
		if (k === 'pages') continue;
		assert.equal(v, ['lostCharRate', 'noiseChars', 'contaminationRate', 'linkMerged', 'linkUnjudged'].includes(k) ? 0 : 1, k);
	}
});

/** The three link counts (the A2 extras, merged and unjudged, are tested in score60). */
const core = (l: { tp: number; fp: number; fn: number }) => ({ tp: l.tp, fp: l.fp, fn: l.fn });

const chen3 = () => {
	const g = gold('chen2023-p3.gold.json');
	return { g, runs: runsOf(g), pred: asPrediction(g, runsOf(g)) };
};

test('injected: blocks out of order lower Kendall tau only', () => {
	const { g, runs, pred } = chen3();
	const swapped = [pred[2]!, pred[1]!, pred[0]!, ...pred.slice(3)];
	const s = summarize([scorePage(g, runs, swapped)]);
	assert.ok(s.kendallTau < 1);
	assert.equal(s.blockF1, 1);
	assert.equal(s.boundaryF1, 1);
});

test('injected: a split paragraph is a false boundary; a merge is a missed one', () => {
	const { g, runs, pred } = chen3();
	const p = pred[1]!, ids = p.sourceSpanIds!;
	const half = Math.floor(ids.length / 2);
	const split = [pred[0]!, { ...p, sourceSpanIds: ids.slice(0, half) }, { ...p, id: 'split', sourceSpanIds: ids.slice(half) }, ...pred.slice(2)];
	const a = scorePage(g, runs, split);
	assert.equal(a.boundary.fp, 1);
	assert.ok(summarize([a]).boundaryF1 < 1 && summarize([a]).exactBlockRate < 1);
	const merged = [pred[0]!, { ...p, sourceSpanIds: [...ids, ...pred[2]!.sourceSpanIds!] }, ...pred.slice(3)];
	const b = scorePage(g, runs, merged);
	assert.equal(b.boundary.fn, 1);
	assert.ok(summarize([b]).blockF1 < 1);
});

test('injected: lost text raises the lost-character rate', () => {
	const { g, runs, pred } = chen3();
	const lost = pred.map((b, i) => (i === 1 ? { ...b, sourceSpanIds: b.sourceSpanIds!.slice(3) } : b));
	const s = summarize([scorePage(g, runs, lost)]);
	assert.ok(s.lostCharRate > 0);
	assert.ok(s.ownership < 1);
});

test('injected: a wrong type and a wrong translate decision are counted', () => {
	const { g, runs, pred } = chen3();
	const wrong = pred.map((b, i) => (i === 0 ? { ...b, type: 'paragraph' as const } : i === 1 ? { ...b, translationMode: 'preserve' as const } : b));
	const s = summarize([scorePage(g, runs, wrong)]);
	assert.ok(s.typeMacroF1 < 1);
	assert.ok(s.translateAccuracy < 1);
});

test('injected: a missing or extra continuation link lowers link F1', () => {
	const { g, pred } = chen3();
	const map = new Map([[g.page, pred]]);
	assert.deepEqual(core(scoreLinks([g], map, [])), { tp: 0, fp: 0, fn: 1 });
	assert.deepEqual(core(scoreLinks([g], map, [['pred-p3-b1', 'pred-p3-b2'], ['pred-p3-b2', 'pred-p3-b3']])), { tp: 1, fp: 1, fn: 0 });
});

test('links are judged at the seam: a sentence kept in one block, or carried by a link between larger blocks, counts', () => {
	const { g, pred } = chen3();
	// The two linked gold blocks (b2 → b3) inside one predicted block: never cut.
	const joined = [pred[0]!, { ...pred[1]!, sourceSpanIds: [...pred[1]!.sourceSpanIds!, ...pred[2]!.sourceSpanIds!] }, ...pred.slice(3)];
	assert.deepEqual(core(scoreLinks([g], new Map([[g.page, joined]]), [])), { tp: 1, fp: 0, fn: 0 });
	// b1 and b2 in one predicted block, b3 in the next, linked: the seam b2 → b3 is carried.
	const column = [{ ...pred[0]!, sourceSpanIds: [...pred[0]!.sourceSpanIds!, ...pred[1]!.sourceSpanIds!] }, ...pred.slice(2)];
	assert.deepEqual(core(scoreLinks([g], new Map([[g.page, column]]), [['pred-p3-b1', 'pred-p3-b3']])), { tp: 1, fp: 0, fn: 0 });
	// The same blocks without the link: missed.
	assert.deepEqual(core(scoreLinks([g], new Map([[g.page, column]]), [])), { tp: 0, fp: 0, fn: 1 });
});

test('injected: a shifted or missing table lowers table IoU and recall', () => {
	const g = gold('esc2024-p16.gold.json');
	const runs = runsOf(g);
	const pred = asPrediction(g, runs);
	const t = g.regions[0]!.bbox;
	const shifted = pred.map(b => (b.tableId ? { ...b, lineRectsPdf: [[t[0], t[1] + 200, t[2], t[3] + 200] as Rect] } : b));
	const s = summarize([scorePage(g, runs, shifted)]);
	assert.ok(s.tableMeanIoU < 1 && s.tableMeanIoU > 0);
	const none = pred.map(b => ({ ...b, tableId: undefined }));
	assert.equal(summarize([scorePage(g, runs, none)]).tableRecall, 0);
});

test('the pipeline on the samples: the corrected pages show the known failures', () => {
	const ctx = (i: number) => ({ pageIndex: i, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 0 });
	const run = (g: GoldPage) => {
		const runs = runsOf(g);
		const page = JSON.parse(readFileSync(join(layout, `${g.doc}-p${g.page}.spans.json`), 'utf8')) as SpanPage;
		return { runs, r: structureSpanPage({ items: page.items, pageWidth: page.pageWidth, pageHeight: page.pageHeight }, ctx(g.page - 1)) };
	};
	// esc2024 p16: the recommendations table is read as body text, so table recall is 0
	// and the class/level letters are lost.
	const esc = gold('esc2024-p16.gold.json');
	const e = run(esc);
	const es = summarize([scorePage(esc, e.runs, e.r.blocks)]);
	assert.equal(es.tableRecall, 0);
	assert.ok(es.lostCharRate > 0);
	// chen2023 p2 was accepted as pre-labelled: the pipeline matches it.
	const p2 = gold('chen2023-p2.gold.json');
	const c = run(p2);
	const cs = summarize([scorePage(p2, c.runs, c.r.blocks)]);
	assert.equal(cs.blockF1, 1);
	assert.equal(cs.boundaryF1, 1);
	// Pre-labelling the pipeline's own output gives a valid gold page that scores 1.
	const draft = prelabelPage(esc.doc, esc.page, e.runs, e.r.blocks, e.r.drops);
	assert.deepEqual(validateGold(draft, e.runs), []);
	assert.equal(summarize([scorePage(draft, e.runs, e.r.blocks)]).blockF1, 1);
});

test('the JSON schema and the validator agree on the vocabulary', async () => {
	const { GOLD_TYPES, IGNORE_REASONS, REGION_KINDS, GOLD_SCHEMA } = await import('../../src/eval/gold');
	const schema = JSON.parse(readFileSync(join(process.cwd(), 'docs/eval/gold.schema.json'), 'utf8'));
	assert.equal(schema.properties.schema.const, GOLD_SCHEMA);
	assert.deepEqual(schema.properties.blocks.items.properties.type.enum, [...GOLD_TYPES]);
	assert.deepEqual(schema.properties.ignore.items.properties.reason.enum, [...IGNORE_REASONS]);
	assert.deepEqual(schema.properties.regions.items.properties.kind.enum, [...REGION_KINDS]);
	// Every sample uses only the fields the schema allows.
	for (const f of samples) {
		const g = gold(f) as unknown as Record<string, unknown>;
		for (const k of Object.keys(g)) assert.ok(k in schema.properties, `${f}: ${k}`);
		for (const b of g.blocks as Record<string, unknown>[]) {
			for (const k of Object.keys(b)) assert.ok(k in schema.properties.blocks.items.properties, `${f}: block.${k}`);
		}
	}
});

test('test–retest: an annotation scored against itself agrees fully; a changed one does not', async () => {
	const { goldAsBlocks } = await import('../../src/eval/score');
	const g = gold('esc2024-p16.gold.json');
	const runs = runsOf(g);
	const same = summarize([scorePage(g, runs, goldAsBlocks(g, runs))]);
	assert.equal(same.blockF1, 1);
	assert.equal(same.boundaryF1, 1);
	assert.equal(same.typeMacroF1, 1);
	assert.equal(same.tableRecall, 1);
	const other = structuredClone(g);
	other.blocks[2]!.spans.push(...other.blocks[3]!.spans);
	other.blocks.splice(3, 1);
	const differ = summarize([scorePage(g, runs, goldAsBlocks(other, runs))]);
	assert.ok(differ.boundaryF1 < 1 && differ.blockF1 < 1);
});
