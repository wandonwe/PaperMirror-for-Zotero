/**
 * TRACE P3 (C4) · a table whose grid runs on into the next text column: the
 * lines of that column, taken as one more table column, become text again —
 * paragraphs, a capitalised short line a heading, a multi-line cell its own
 * block — and the proposal passes the gate. A table column of numbers or
 * labels in the table's own column is left alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spilledColumn, tableSpillRefiner } from '../../src/reader/refine/tableSpill';
import { checkProposal } from '../../src/reader/refine/gate';
import type { RefineInput, Rect } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';

const runs: RefineInput['runs'][number][] = [];
const run = (text: string, r: Rect): number => {
	runs.push({ sid: runs.length, text, rect: r });
	return runs.length - 1;
};
const cell = (row: number, col: number, text: string, x: number, column: number): SourceBlock => {
	const r: Rect = [x, 700 - row * 12, x + (column === 1 ? 200 : 60), 707 - row * 12];
	return {
		id: `t-r${row}-c${col}`,
		pageIndex: 0,
		order: 0,
		readingIndex: 0,
		type: 'paragraph',
		sourceText: text,
		sourceSpanIds: [run(text, r)],
		lineRectsPdf: [r],
		tableId: 't',
		tableRow: row,
		tableCol: col,
		column,
		fontSize: 8
	} as SourceBlock;
};
const prose = [
	'and CT delayed enhancement did not result in a sig-',
	'nificant increase in AUC at either the patient and',
	'vessel level compared to dynamic CTP alone.',
	'DISCUSSION',
	'AMPLIFiED is a prospective, multicenter study that'
];
const blocks: SourceBlock[] = [];
for (let row = 0; row < 5; row++) {
	blocks.push(cell(row, 0, `Label ${row}`, 50, 0), cell(row, 1, `${10 + row}`, 170, 0));
}
for (let row = 0; row < 5; row++) blocks.push(cell(row, 2, prose[row]!, 260, 1));
blocks.forEach((b, i) => Object.assign(b, { readingIndex: i, order: i }));
const input = (faults: string[] = ['table-range']): RefineInput => ({
	pageIndex: 0,
	pageWidth: 595,
	pageHeight: 794,
	runs,
	blocks,
	confidence: { level: 'medium', points: 1, signals: {}, suspects: [], faults, stats: {} } as unknown as RefineInput['confidence']
});

test('the spilled column is found; numbers and labels in the table column are not', () => {
	assert.deepEqual(spilledColumn(input())?.map(c => c.tableCol), [2, 2, 2, 2, 2]);
	assert.ok(!tableSpillRefiner.applies(input([])), 'only on a table-range fault');
});

test('its lines become paragraphs and a heading, and the proposal passes the gate', () => {
	const p = tableSpillRefiner.refine(input())!;
	assert.deepEqual(p.blocks.map(b => [b.type, b.sourceText]), [
		[
			'paragraph',
			'and CT delayed enhancement did not result in a significant increase in AUC at either the patient and vessel level compared to dynamic CTP alone.'
		],
		['heading', 'DISCUSSION'],
		['paragraph', 'AMPLIFiED is a prospective, multicenter study that']
	]);
	assert.ok(p.blocks.every(b => b.tableId === undefined));
	assert.deepEqual(checkProposal(input(), p), []);
});
