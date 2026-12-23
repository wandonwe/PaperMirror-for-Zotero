/**
 * TRACE B2 · a table printed sideways (2897 p15, 3386 p9, 3145 p20). Its runs
 * were dropped (reason 'rotated-table'), so the whole table stayed in the
 * source language. The refiner turns them upright, reads them with the page
 * rules (caption, header, cells) and sets the blocks back on the page with
 * `textTurn`; the proposal takes in only runs no block held and passes the gate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frame, joinCaption, readingOrder, rotatedTableRefiner, turnOf, type Turn } from '../../src/reader/refine/rotatedTable';
import { applyProposal, checkProposal } from '../../src/reader/refine/gate';
import type { RefineInput, RefineRun, Rect } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';
import { textTurnWritingMode } from '../../src/ui/strictPageReplacement';
import { inkTurn } from '../../src/ui/textInkBounds';

/**
 * A 4-column table of 6 rows laid out upright (x along a line, y down the
 * page), then turned onto a portrait page. Upright line k sits k × 12 pt below
 * the top; turned 90 it becomes a sideways line at x = 100 + 12k read upward.
 */
function sidewaysTable(turn: Turn): RefineRun[] {
	const lines: { text: string; x: number }[][] = [
		[{ text: 'Table 4', x: 0 }],
		[{ text: 'Radiolucent lines reported by each observer for every periprosthetic zone.', x: 0 }],
		[{ text: 'Zone', x: 0 }, { text: 'Observer 1', x: 120 }, { text: 'Observer 2', x: 220 }, { text: 'Agreement', x: 320 }],
		[{ text: 'Zone 1', x: 0 }, { text: '15 (29%)', x: 120 }, { text: '16 (31%)', x: 220 }, { text: '0.719', x: 320 }],
		[{ text: 'Zone 2', x: 0 }, { text: '7 (13%)', x: 120 }, { text: '13 (25%)', x: 220 }, { text: '0.515', x: 320 }],
		[{ text: 'Zone 3', x: 0 }, { text: '1 (2%)', x: 120 }, { text: '3 (6%)', x: 220 }, { text: '0.485', x: 320 }],
		[{ text: 'Zone 4', x: 0 }, { text: '6 (12%)', x: 120 }, { text: '7 (13%)', x: 220 }, { text: '0.912', x: 320 }],
		[{ text: 'Zone 5', x: 0 }, { text: '3 (6%)', x: 120 }, { text: '2 (4%)', x: 220 }, { text: '0.790', x: 320 }]
	];
	const runs: RefineRun[] = [];
	lines.forEach((line, k) => {
		for (const { text, x } of line) {
			const len = text.length * 4.2, start = 100 + x;
			// 90: read upward, first line on the left. 270: read downward, first line on the right.
			const rect: Rect = turn === 90
				? [100 + 12 * k, start, 108 + 12 * k, start + len]
				: [500 - 12 * k - 8, 700 - start - len, 500 - 12 * k, 700 - start];
			runs.push({ sid: runs.length, text, rect, fontSize: 8 });
		}
	});
	return runs;
}

function input(turn: Turn): RefineInput {
	const runs = sidewaysTable(turn);
	// One upright block of the page's own (a page number), which keeps its place.
	runs.push({ sid: runs.length, text: '1307', rect: [290, 30, 310, 38], fontSize: 8 });
	const own: SourceBlock = {
		id: 'p0-b0',
		pageIndex: 0,
		order: 0,
		readingIndex: 0,
		type: 'paragraph',
		sourceText: '1307',
		sourceSpanIds: [runs.length - 1],
		lineRectsPdf: [[290, 30, 310, 38]],
		fontSize: 8
	} as SourceBlock;
	return {
		pageIndex: 0,
		pageWidth: 612,
		pageHeight: 792,
		runs,
		blocks: [own],
		confidence: { level: 'high', points: 0, signals: {}, suspects: [], faults: [], stats: {} } as unknown as RefineInput['confidence'],
		drops: runs.slice(0, -1).map(r => ({ sid: r.sid, reason: 'rotated-table' }))
	};
}

test('the side the "Table N" label is on says which way the table is turned', () => {
	assert.equal(turnOf(sidewaysTable(90)), 90);
	assert.equal(turnOf(sidewaysTable(270)), 270);
});

test('turning upright and back gives the same rectangle', () => {
	for (const turn of [90, 270] as const) {
		const runs = sidewaysTable(turn);
		const f = frame(runs, turn);
		for (const r of runs) {
			const u = f.up(r.rect);
			assert.ok(u[2] - u[0] > u[3] - u[1] || r.text.length < 3, `${r.text} is upright (wider than tall)`);
			assert.deepEqual(f.back(u).map(v => Math.round(v * 1000) / 1000), r.rect);
		}
	}
});

for (const turn of [90, 270] as const) {
	test(`a table turned ${turn}°: cells, caption and textTurn, through the gate`, () => {
		const page = input(turn);
		assert.ok(rotatedTableRefiner.applies(page));
		const proposal = rotatedTableRefiner.refine(page);
		assert.ok(proposal, 'a proposal');
		assert.deepEqual(checkProposal(page, proposal), []);
		const blocks = proposal.blocks;
		assert.ok(blocks.every(b => b.textTurn === turn && b.pageIndex === 0));
		// Every sideways run is held, once.
		const held = blocks.flatMap(b => b.sourceSpanIds ?? []).sort((a, b) => a - b);
		assert.deepEqual(held, page.drops!.map(d => d.sid));
		const cells = blocks.filter(b => b.tableRow !== undefined && b.tableCol !== undefined);
		assert.ok(cells.length >= 20, `${cells.length} cells`);
		const cell = (t: string) => cells.find(c => c.sourceText === t);
		assert.ok(cell('Zone 3') && cell('0.485'));
		assert.equal(cell('Zone 3')!.tableRow, cell('0.485')!.tableRow, 'one row');
		assert.ok(cell('Zone 3')!.tableCol! < cell('0.485')!.tableCol!, 'label column first');
		assert.equal(cell('Zone 3')!.translationMode, 'translate');
		assert.equal(cell('0.485')!.translationMode, 'preserve');
		// Caption before the cells, cells row by row.
		const first = blocks[0]!;
		assert.match(first.sourceText, /^Table 4/);
		const rows = cells.map(c => c.tableRow!);
		assert.deepEqual(rows, [...rows].sort((a, b) => a - b));
		// Back on the page: each block lies over its own sideways runs.
		for (const b of blocks) {
			const own = b.sourceSpanIds!.map(s => page.runs[s]!.rect);
			for (const r of b.lineRectsPdf ?? []) {
				assert.ok(
					r[0] >= Math.min(...own.map(o => o[0])) - 0.01 && r[2] <= Math.max(...own.map(o => o[2])) + 0.01,
					`${b.sourceText} line inside its runs`
				);
				assert.ok(r[3] - r[1] > r[2] - r[0] || b.sourceText.length < 3, `${b.sourceText} line runs along the page`);
			}
		}
		// The box is measured from the top of the page, around the block's lines.
		for (const b of blocks.filter(x => x.boundingBox && x.lineRectsPdf?.length)) {
			const ls = b.lineRectsPdf! as Rect[];
			const top = page.pageHeight - Math.max(...ls.map(r => r[3]));
			assert.ok(Math.abs(b.boundingBox!.y - top) < 1.5, `${b.sourceText}: box top ${b.boundingBox!.y} vs lines ${top}`);
			assert.ok(Math.abs(b.boundingBox!.x - Math.min(...ls.map(r => r[0]))) < 1.5, `${b.sourceText}: box left`);
		}
		// The page's own block keeps its place; the table follows it.
		const after = applyProposal(page, proposal);
		assert.equal(after[0]!.id, 'p0-b0');
		assert.deepEqual(after.map(b => b.readingIndex), after.map((_, i) => i));
	});
}

test('no sideways runs, no proposal', () => {
	const page = { ...input(90), drops: [] };
	assert.equal(rotatedTableRefiner.applies(page), false);
});

test('reading order: what stands above the table, the cells by row, then notes', () => {
	const b = (
		id: string,
		top: number,
		row?: number,
		col?: number
	): SourceBlock => ({
		id,
		pageIndex: 0,
		order: 0,
		type: 'paragraph',
		sourceText: id,
		lineRectsPdf: [[0, top - 8, 50, top]],
		...(row !== undefined ? { tableId: 't', tableRow: row, tableCol: col } : {})
	} as SourceBlock);
	const order = readingOrder([b('note', 100), b('r1c0', 300, 1, 0), b('caption', 500), b('r0c1', 400, 0, 1), b('r0c0', 400, 0, 0)]);
	assert.deepEqual(order.map(x => x.id), ['caption', 'r0c0', 'r0c1', 'r1c0', 'note']);
});

test('the overlay sets turned text the way the source runs', () => {
	assert.equal(textTurnWritingMode(90), 'sideways-lr');
	assert.equal(textTurnWritingMode(270), 'sideways-rl');
	// The ink check reads the glyphs upright: a further quarter turn on top of the page's.
	assert.equal(inkTurn(0, 0), 0);
	assert.equal(inkTurn(0, 90), 270);
	assert.equal(inkTurn(0, 270), 90);
	assert.equal(inkTurn(90, 90), 0);
	assert.equal(inkTurn(270, 270), 0);
});

test('the plugin turns refiners on only by name; none by default', async () => {
	const { builtinRefiners, parseRefinerList } = await import('../../src/reader/refine/builtin');
	const { refinerSignature } = await import('../../src/reader/refine/registry');
	assert.deepEqual(parseRefinerList(''), []);
	assert.deepEqual(parseRefinerList(undefined), []);
	assert.deepEqual(parseRefinerList(' rotated-table, nonsense ,rotated-table'), ['rotated-table']);
	const none = builtinRefiners([]);
	assert.equal(none.mode, 'off');
	assert.equal(refinerSignature(none.refiners), '');
	const turned = builtinRefiners(['rotated-table']);
	assert.equal(turned.mode, 'on');
	assert.equal(refinerSignature(turned.refiners), 'rotated-table@3');
});

test('the caption line left on its own joins the caption (3386 p9)', () => {
	const b = (
		id: string,
		type: string,
		text: string,
		top: number,
		extra: Partial<SourceBlock> = {}
	): SourceBlock => ({
		id,
		pageIndex: 0,
		order: 0,
		type,
		sourceText: text,
		fontSize: 8,
		sourceSpanIds: [top],
		lineRectsPdf: [[50, top - 8, 500, top]],
		boundingBox: { x: 50, y: 792 - top, width: 450, height: 8 },
		...extra
	} as SourceBlock);
	const cap = b('c', 'table', 'TABLE 4 Radiolucent lines assessed as described by', 700);
	const line = b('l', 'paragraph', 'Meneghini et al. [20] in both groups.', 690);
	const cell = b('x', 'paragraph', 'Zone 1', 660, { tableId: 't', tableRow: 0, tableCol: 0 });
	const out = joinCaption([cap, line, cell]);
	assert.deepEqual(out.map(x => x.id), ['c', 'x']);
	assert.equal(out[0]!.sourceText, 'TABLE 4 Radiolucent lines assessed as described by Meneghini et al. [20] in both groups.');
	assert.deepEqual(out[0]!.sourceSpanIds, [700, 690]);
	assert.equal(out[0]!.lineRectsPdf!.length, 2);
	// Far below, or a table cell: not joined.
	assert.equal(joinCaption([cap, b('n', 'paragraph', 'Note: values are means.', 600), cell]).length, 3);
	assert.equal(joinCaption([cap, cell]).length, 2);
});

/**
 * 3244 p5: six map panels over a column of chart panels, each with its own
 * sideways axis title. Together the titles pass the size of a small table; the
 * panels' upright titles, legends and tick labels outweigh them.
 */
test('the axis titles of a many-panel chart are not a sideways table (3244 p5, p7)', () => {
	const runs: RefineRun[] = [];
	const add = (text: string, rect: Rect) => runs.push({ sid: runs.length, text, rect, fontSize: 7 });
	const axes = ['outdoor temp (°C)', 'outdoor RH (%)', 'indoor RH (%)', 'indoor RH / outdoor RH'];
	for (let row = 0; row < 4; row++) {
		for (let col = 0; col < 3; col++) add(axes[row]!, [80 + 160 * col, 600 - 130 * row, 87 + 160 * col, 660 - 130 * row]);
	}
	const sideways = runs.length;
	// The panels' tick labels are dropped with the axis titles (short runs in their box).
	for (let row = 0; row < 4; row++) {
		for (let col = 0; col < 3; col++) {
			for (let t = 0; t < 14; t++) add(String(10 * (t + 1)), [95 + 160 * col + 7 * t, 600 - 130 * row, 100 + 160 * col + 7 * t, 607 - 130 * row]);
		}
	}
	const dropped = runs.length;
	for (let row = 0; row < 4; row++) {
		for (let col = 0; col < 3; col++) {
			add('collective outbreak timeline', [95 + 160 * col, 662 - 130 * row, 190 + 160 * col, 669 - 130 * row]);
			add('month of calendar year 2020', [95 + 160 * col, 590 - 130 * row, 190 + 160 * col, 597 - 130 * row]);
		}
	}
	const page: RefineInput = { ...input(90), runs, blocks: [], drops: runs.slice(0, dropped).map(r => ({ sid: r.sid, reason: 'rotated-table' })) };
	assert.ok(runs.slice(0, sideways).reduce((n, r) => n + r.text.replace(/\s+/g, '').length, 0) >= 120, 'as much sideways text as a small table');
	assert.equal(rotatedTableRefiner.applies(page), false);
	assert.equal(rotatedTableRefiner.refine(page), null);
});
