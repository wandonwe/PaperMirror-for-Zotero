/**
 * TRACE P3 (C2–C4) · refiners. Every gate check refuses a proposal built to
 * break it; shadow mode never changes the blocks; "on" applies only an
 * enabled refiner's passing proposal; the null refiner changes nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyProposal, checkProposal } from '../../src/reader/refine/gate';
import { makeRefinerSet, refinerSignature, runRefiners } from '../../src/reader/refine/registry';
import { nullRefiner } from '../../src/reader/refine/nullRefiner';
import type { RefineInput, Refiner, RefineProposal, Rect } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';
import { structureSpanPage } from '../../src/reader/pagePipeline';

// Four runs per line, three blocks of two lines each: block k holds runs 8k..8k+7.
const runs = Array.from({ length: 24 }, (_, sid) => {
	const line = Math.floor(sid / 4), col = sid % 4;
	return { sid, text: `w${sid}`, rect: [70 + col * 50, 700 - line * 12, 110 + col * 50, 709 - line * 12] as Rect };
});
const blockOf = (k: number, extra: Partial<SourceBlock> = {}): SourceBlock => {
	const ids = Array.from({ length: 8 }, (_, i) => 8 * k + i);
	return {
		id: `b${k}`,
		pageIndex: 0,
		order: k,
		readingIndex: k,
		type: 'paragraph',
		sourceText: ids.map(i => `w${i}`).join(' '),
		sourceSpanIds: ids,
		lineRectsPdf: [[70, 700 - (2 * k) * 12, 260, 709 - (2 * k) * 12], [70, 700 - (2 * k + 1) * 12, 260, 709 - (2 * k + 1) * 12]],
		...extra
	} as SourceBlock;
};
const input = (blocks = [blockOf(0), blockOf(1), blockOf(2)]): RefineInput => ({
	pageIndex: 0,
	pageWidth: 595,
	pageHeight: 794,
	runs,
	blocks,
	confidence: { level: 'high', score: 1, reasons: [] } as unknown as RefineInput['confidence']
});
// A valid proposal: block 1 split into its two lines.
const split = (): RefineProposal => {
	const b = blockOf(1);
	return {
		scope: [...b.sourceSpanIds!],
		blocks: [
			{ ...b, id: 'b1a', sourceText: 'w8 w9 w10 w11', sourceSpanIds: [8, 9, 10, 11], lineRectsPdf: [b.lineRectsPdf![0]!] },
			{ ...b, id: 'b1b', sourceText: 'w12 w13 w14 w15', sourceSpanIds: [12, 13, 14, 15], lineRectsPdf: [b.lineRectsPdf![1]!] }
		]
	};
};

test('a well-formed proposal passes and goes where the replaced block stood', () => {
	assert.deepEqual(checkProposal(input(), split()), []);
	assert.deepEqual(applyProposal(input(), split()).map(b => b.id), ['b0', 'b1a', 'b1b', 'b2']);
});

test('1 scope: taking a run held by another block is refused', () => {
	const p = split();
	p.blocks[1] = { ...p.blocks[1]!, sourceText: p.blocks[1]!.sourceText + ' w16', sourceSpanIds: [...p.blocks[1]!.sourceSpanIds!, 16] };
	assert.ok(checkProposal(input(), p).some(v => v.startsWith('scope:')));
});

test('2 conservation: a lost run, a run held twice, invented text', () => {
	const lost = split();
	lost.blocks[1] = { ...lost.blocks[1]!, sourceText: 'w12 w13 w14', sourceSpanIds: [12, 13, 14] };
	assert.ok(checkProposal(input(), lost).some(v => /runs lost/.test(v)));
	const twice = split();
	twice.blocks[1] = { ...twice.blocks[1]!, sourceText: 'w11 w12 w13 w14 w15', sourceSpanIds: [11, 12, 13, 14, 15] };
	assert.ok(checkProposal(input(), twice).some(v => /held twice/.test(v)));
	const invented = split();
	invented.blocks[0] = { ...invented.blocks[0]!, sourceText: 'w8 w9 w10 w11 extra' };
	assert.ok(checkProposal(input(), invented).some(v => /text is not its runs/.test(v)));
});

test('3 ir: a proposal that adds an IR violation (a duplicate id) is refused', () => {
	const p = split();
	p.blocks[1] = { ...p.blocks[1]!, id: 'b0' };
	assert.ok(checkProposal(input(), p).some(v => v.startsWith('ir:')));
});

test('4 protected: a display formula or page furniture is never replaced', () => {
	const formula = blockOf(1, { translationMode: 'preserve', preserveReason: 'display-formula' });
	assert.ok(checkProposal(input([blockOf(0), formula, blockOf(2)]), split()).some(v => v.startsWith('protected:')));
	const head = blockOf(1, { sourceRegion: { id: 'f', kind: 'page-furniture', boundsPdf: [0, 0, 1, 1] } } as Partial<SourceBlock>);
	assert.ok(checkProposal(input([blockOf(0), head, blockOf(2)]), split()).some(v => v.startsWith('protected:')));
});

test('5 order: replacing blocks that are not neighbours in reading order is refused', () => {
	const b0 = blockOf(0), b2 = blockOf(2);
	const p: RefineProposal = {
		scope: [...b0.sourceSpanIds!, ...b2.sourceSpanIds!],
		blocks: [{
			...b0,
			id: 'm',
			sourceText: `${b0.sourceText} ${b2.sourceText}`,
			sourceSpanIds: [...b0.sourceSpanIds!, ...b2.sourceSpanIds!],
			lineRectsPdf: [...b0.lineRectsPdf!, ...b2.lineRectsPdf!]
		}]
	};
	assert.ok(checkProposal(input(), p).some(v => v.startsWith('order:')));
});

test('6 boundary: no line rectangles, or a line outside its runs or the page', () => {
	const none = split();
	none.blocks[0] = { ...none.blocks[0]!, lineRectsPdf: [] };
	assert.ok(checkProposal(input(), none).some(v => /no line rectangles/.test(v)));
	const far = split();
	far.blocks[0] = { ...far.blocks[0]!, lineRectsPdf: [[70, 100, 260, 109]] };
	assert.ok(checkProposal(input(), far).some(v => v.startsWith('boundary:')));
	const off = split();
	off.blocks[0] = { ...off.blocks[0]!, lineRectsPdf: [[70, 688, 900, 697]] };
	assert.ok(checkProposal(input(), off).some(v => v.startsWith('boundary:')));
});

const splitter: Refiner = { id: 'split-b1', version: 1, applies: () => true, refine: () => split() };

test('7 enabled · shadow never changes the blocks; on applies only an enabled refiner', () => {
	const shadowOnly = makeRefinerSet([{ refiner: splitter }]);
	const shadow = runRefiners(input(), 'shadow', shadowOnly);
	assert.deepEqual(shadow.blocks.map(b => b.id), ['b0', 'b1', 'b2']);
	assert.equal(shadow.diagnostics[0]!.outcome, 'shadow-passed');
	const disabled = runRefiners(input(), 'on', shadowOnly);
	assert.deepEqual(disabled.blocks.map(b => b.id), ['b0', 'b1', 'b2'], 'a disabled refiner stays shadow-only');
	const enabled = makeRefinerSet([{ refiner: splitter, enabled: true }]);
	const on = runRefiners(input(), 'on', enabled);
	assert.deepEqual(on.blocks.map(b => b.id), ['b0', 'b1a', 'b1b', 'b2']);
	assert.equal(on.diagnostics[0]!.outcome, 'applied');
	assert.equal(refinerSignature(enabled), 'split-b1@1');
	// A rejected proposal is never applied, even when enabled.
	const lossy = makeRefinerSet([{ refiner: { ...splitter, refine: () => ({ ...split(), blocks: split().blocks.slice(0, 1) }) }, enabled: true }]);
	const rejected = runRefiners(input(), 'on', lossy);
	assert.deepEqual(rejected.blocks.map(b => b.id), ['b0', 'b1', 'b2']);
	assert.equal(rejected.diagnostics[0]!.outcome, 'rejected');
	assert.throws(() => makeRefinerSet([{ refiner: { ...splitter, version: 0 } }]));
});

test('C4 · the null refiner runs the whole chain and changes nothing on a real page', () => {
	const refiners = makeRefinerSet([{ refiner: nullRefiner, enabled: true }]);
	const items = Array.from({ length: 30 }, (_, i) => ({
		text: `line ${i} of the paragraph text that runs on.`,
		rect: [70, 700 - i * 11.5, 520, 709.5 - i * 11.5] as Rect,
		fontSize: 9.5
	}));
	const ctx = { pageIndex: 0, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 9.5 };
	const off = structureSpanPage({ items, pageWidth: 595, pageHeight: 794 }, ctx);
	const on = structureSpanPage({ items, pageWidth: 595, pageHeight: 794 }, { ...ctx, refine: 'on', refiners });
	assert.deepEqual(on.blocks, off.blocks);
	assert.equal(on.refine?.[0]?.outcome, 'no-change');
	assert.equal(off.refine, undefined);
});
