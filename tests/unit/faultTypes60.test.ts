/**
 * TRACE P3 (C1) · fault types route a page to a refiner. Signals map to their
 * fault; "table-range" is raised when a line of body prose lies inside a
 * table's box (2699 p9, 3276 p3, 3285 p3) and not for prose beside a table;
 * it adds no points, so the confidence level is unchanged.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPageStructure } from '../../src/reader/structureConfidence';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
const box = (r: Rect) => ({ x: r[0], y: 794 - r[3], width: r[2] - r[0], height: r[3] - r[1] });
const cell = (
	i: number,
	r: Rect
): SourceBlock => ({
	id: `c${i}`,
	pageIndex: 0,
	order: i,
	type: 'paragraph',
	sourceText: `${i}.5`,
	tableId: 't',
	lineRectsPdf: [r],
	boundingBox: box(r),
	translationMode: 'preserve'
} as SourceBlock);
const prose = (
	id: string,
	lines: Rect[]
): SourceBlock => ({
	id,
	pageIndex: 0,
	order: 9,
	type: 'paragraph',
	sourceText: 'This is a sentence of body text that runs long enough to count as prose for the test here.',
	lineRectsPdf: lines,
	boundingBox: box(lines[0]!)
} as SourceBlock);
const base = { breaks: [], pageWidth: 595, bodyFontSize: 10, styleReady: true };

test('prose inside a table box is a table-range fault; prose beside it is not; the level does not move', () => {
	const cells = [cell(1, [300, 600, 340, 610]), cell(2, [450, 600, 490, 610]), cell(3, [300, 500, 340, 510]), cell(4, [450, 500, 490, 510])];
	const swallowed = assessPageStructure({ ...base, blocks: [...cells, prose('p', [[310, 550, 480, 560], [310, 538, 480, 548]])] });
	assert.ok(swallowed.faults.includes('table-range'));
	assert.ok(swallowed.suspects.includes('c1'));
	const beside = assessPageStructure({ ...base, blocks: [...cells, prose('p', [[60, 550, 280, 560], [60, 538, 280, 548]])] });
	assert.ok(!beside.faults.includes('table-range'));
	assert.equal(swallowed.level, beside.level);
	assert.equal(swallowed.points, beside.points);
});

test('signals map to their fault types', () => {
	const giant = { ...prose('g', [[60, 700, 280, 710], [60, 688, 280, 698]]), sourceText: 'x '.repeat(1400) } as SourceBlock;
	const r = assessPageStructure({ ...base, styleReady: false, blocks: [giant] });
	assert.ok(r.faults.includes('merged-paragraphs'));
	assert.ok(r.faults.includes('no-style'));
	assert.deepEqual(assessPageStructure({ ...base, blocks: [] }).faults, []);
});
