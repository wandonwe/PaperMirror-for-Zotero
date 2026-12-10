/**
 * TRACE 6.0 (C2) · labels inside figures drawn with vector paths. Shadow only
 * (not in DEFAULT_REFINERS): on the validation set (totals, 2026-12-06) it
 * typed 20 of 308 gold figure labels right (0 before) but took 210 real table
 * blocks from tables, so it stays off until dev has the cases to tune on.
 *
 * Also here: a refiner may return several proposals, each gated on its own —
 * a figure's labels are interleaved in reading order with tick values already
 * kept in the original (2699 p10), and the order check (gate 5) is not relaxed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figureZones, vectorFigureProposals } from '../../src/reader/refine/vectorFigures';
import { makeRefinerSet, runRefiners } from '../../src/reader/refine/registry';
import { DEFAULT_REFINERS } from '../../src/reader/refine/builtin';
import type { RefineInput, Refiner, Rect } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';

/** A plot: axes with ticks, and a curve drawn as a polyline. */
function plot(x0: number, y0: number): Rect[] {
	const segs: Rect[] = [[x0, y0, x0 + 120, y0], [x0, y0, x0, y0 + 90]];
	for (let k = 1; k <= 5; k++) segs.push([x0 + k * 20, y0, x0 + k * 20, y0 - 3], [x0, y0 + k * 15, x0 - 3, y0 + k * 15]);
	for (let k = 0; k < 10; k++) segs.push([x0 + k * 12, y0 + k * 8, x0 + (k + 1) * 12, y0 + (k + 1) * 8 + (k % 2)]);
	return segs;
}

test('a plot is a figure; a ruled table and a logo are not', () => {
	const zones = figureZones(plot(100, 400), 612);
	assert.equal(zones.length, 1);
	assert.equal(zones[0]!.evidence, 'curves');
	const axesOnly = figureZones(plot(100, 400).slice(0, 12), 612);
	assert.deepEqual(axesOnly.map(z => z.evidence), ['axes']);
	// Three-rule table: horizontals only.
	assert.deepEqual(figureZones([[72, 700, 540, 700], [72, 680, 540, 680], [72, 560, 540, 560]], 612), []);
	// A small slanted mark (a logo) is too small to be a figure.
	assert.deepEqual(figureZones(Array.from({ length: 12 }, (_, k) => [500 + k, 750, 503 + k, 756] as Rect), 612), []);
});

const run = (sid: number, text: string, x: number, y: number) => ({ sid, text, rect: [x, y, x + text.length * 4, y + 7] as Rect, fontSize: 7 });
const block = (id: string, order: number, sids: number[], text: string, extra: Partial<SourceBlock> = {}): SourceBlock =>
	({
		id,
		pageIndex: 0,
		order,
		type: 'table',
		sourceText: text,
		sourceSpanIds: sids,
		lineRectsPdf: [],
		translationMode: 'translate',
		fontSize: 7,
		...extra
	}) as SourceBlock;

test('labels interleaved with kept tick values become one proposal per stretch', () => {
	const runs = [
		run(0, 'Sensitivity', 70, 450),
		run(1, '20', 88, 415),
		run(2, '100-Specificity', 150, 385),
		run(3, 'Body text that follows the figure on the page.', 72, 200)
	];
	const blocks = [
		block('a', 0, [0], 'Sensitivity'),
		block('t', 1, [1], '20', { type: 'paragraph', translationMode: 'preserve', preserveReason: 'display-formula' }),
		block('b', 2, [2], '100-Specificity'),
		block('c', 3, [3], runs[3]!.text, { type: 'paragraph' })
	];
	const input = { pageIndex: 0, pageWidth: 612, pageHeight: 792, runs, blocks, confidence: {} as never, segments: plot(100, 400) } as RefineInput;
	const proposals = vectorFigureProposals(input)!;
	assert.equal(proposals.length, 2, 'the protected tick block splits the labels into two stretches');
	assert.deepEqual(proposals.map(p => p.scope), [[0], [2]]);
	assert.ok(proposals.every(p => p.blocks.every(b => b.figureLabel && b.translationMode === 'translate')));
	const r = runRefiners(
		input,
		'on',
		makeRefinerSet([{ refiner: { id: 'vector-figures', version: 1, applies: () => true, refine: vectorFigureProposals }, enabled: true }])
	);
	assert.equal(r.diagnostics[0]!.outcome, 'applied');
	assert.deepEqual(
		r.blocks.map(b => b.id),
		['p0-vfig-0', 't', 'p0-vfig-1', 'c'],
		'each replacement where its stretch stood; the tick value and the prose untouched'
	);
});

test('several proposals: each is gated on its own', () => {
	const runs = [run(0, 'one', 72, 700), run(1, 'two', 72, 680)];
	const blocks = [block('a', 0, [0], 'one', { type: 'paragraph' }), block('b', 1, [1], 'two', { type: 'paragraph' })];
	const input = { pageIndex: 0, pageWidth: 612, pageHeight: 792, runs, blocks, confidence: {} as never } as RefineInput;
	const remade = (b: SourceBlock, id: string) => ({ ...b, id, type: 'heading' as const, lineRectsPdf: [runs[b.sourceSpanIds![0]!]!.rect] });
	const refiner: Refiner = {
		id: 'two',
		version: 1,
		applies: () => true,
		// The first is fine; the second drops its run (conservation) and is refused alone.
		refine: () => [{ scope: [0], blocks: [remade(blocks[0]!, 'a2')] }, { scope: [1], blocks: [] }]
	};
	const r = runRefiners(input, 'on', makeRefinerSet([{ refiner, enabled: true }]));
	assert.equal(r.diagnostics[0]!.outcome, 'applied');
	assert.ok(r.diagnostics[0]!.violations.some(v => v.startsWith('#2 conservation')), JSON.stringify(r.diagnostics[0]!.violations));
	assert.deepEqual(r.blocks.map(b => b.id), ['a2', 'b']);
});

test('vector-figures is not on by default', () => {
	assert.ok(!DEFAULT_REFINERS.includes('vector-figures'));
});

test('a table drawn as filled cells has no ticks; 1.3 pt ticks still count (3244 p14, 3085 p5)', async () => {
	const { evenlySpaced } = await import('../../src/reader/refine/vectorFigures');
	const rect = (x0: number, y0: number, x1: number, y1: number): Rect[] => [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];
	// 2×2 table as cell rectangles, with 6 pt header strips: the strips' short sides touch rules at both ends.
	const table = [
		...rect(312, 719, 427, 776),
		...rect(427, 749, 553, 776),
		...rect(427, 719, 553, 749),
		...rect(312, 719, 427, 725),
		...rect(427, 749, 553, 755),
		...rect(427, 719, 553, 725)
	];
	assert.deepEqual(figureZones(table, 612), []);
	// Axes box with 1.3 pt inward ticks every 13.3 pt.
	const axes: Rect[] = [[242, 552, 375, 552], [242, 552, 242, 658]];
	for (let k = 0; k <= 8; k++) axes.push([242 + k * 13.3, 552, 242 + k * 13.3, 553.3], [242, 552 + k * 10.5, 243.3, 552 + k * 10.5]);
	assert.deepEqual(figureZones(axes, 612).map(z => z.evidence), ['axes']);
	assert.equal(evenlySpaced([1, 2, 3]), true);
	assert.equal(evenlySpaced([1, 2, 7]), false);
});
