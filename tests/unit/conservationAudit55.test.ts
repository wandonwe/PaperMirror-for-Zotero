/**
 * 5.5 · text conservation audit: every visible span should be in exactly one
 * block. The audit counts the ones that are not, and never looks at text.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditConservation, OWNERSHIP_OVERLAP } from '../../src/reader/conservationAudit';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
const block = (
	id: string,
	lines: Rect[]
): SourceBlock => ({ id, pageIndex: 0, order: 0, type: 'paragraph', sourceText: '', lineRectsPdf: lines } as unknown as SourceBlock);
const span = (text: string, rect: Rect) => ({ text, rect });

test('a span inside one block line is owned once', () => {
	const a = auditConservation([span('word', [50, 700, 90, 710])], [block('b1', [[50, 700, 290, 710]])]);
	assert.deepEqual(a, { spans: 1, unowned: [], multiplyOwned: [], unownedChars: 0 });
});

test('a span outside every line is unowned, with its characters counted', () => {
	const a = auditConservation([span('kept', [50, 700, 90, 710]), span('lost text', [50, 600, 120, 610])], [block('b1', [[50, 700, 290, 710]])]);
	assert.deepEqual(a.unowned, [1]);
	assert.equal(a.unownedChars, 8, 'whitespace is not counted');
	assert.equal(a.spans, 2);
});

test('a span two blocks both claim is multiply owned', () => {
	const a = auditConservation([span('dup', [50, 700, 90, 710])], [block('b1', [[50, 700, 290, 710]]), block('b2', [[40, 698, 100, 712]])]);
	assert.deepEqual(a.multiplyOwned, [0]);
	assert.deepEqual(a.unowned, []);
});

test('ownership needs the overlap threshold; a block bounding box alone does not own', () => {
	// Covered by 60%: below the threshold.
	assert.ok(OWNERSHIP_OVERLAP > 0.6);
	const partial = auditConservation([span('edge', [50, 700, 100, 710])], [block('b1', [[70, 700, 290, 710]])]);
	assert.deepEqual(partial.unowned, [0]);
	// A block without line rectangles owns nothing, however large it is.
	const noLines = auditConservation(
		[span('word', [50, 700, 90, 710])],
		[{ ...block('b1', []), boundingBox: { x: 0, y: 0, width: 600, height: 800 } } as SourceBlock]
	);
	assert.deepEqual(noLines.unowned, [0]);
});

test('blank spans and spans without a usable rectangle are left out of the count', () => {
	const a = auditConservation([span('  ', [50, 700, 90, 710]), span('x', [50, 700, 50, 710]), span('y', [Number.NaN, 0, 1, 1])], []);
	assert.deepEqual(a, { spans: 0, unowned: [], multiplyOwned: [], unownedChars: 0 });
});

test('lines far above or below a span do not stop the scan from finding its owner', () => {
	const lines: Rect[] = Array.from({ length: 20 }, (_, i) => [50, 100 + 30 * i, 290, 110 + 30 * i] as Rect);
	const a = auditConservation([span('mid', [60, 400, 90, 410]), span('top', [60, 670, 90, 680])], [block('b1', lines)]);
	assert.deepEqual(a.unowned, []);
	assert.equal(a.spans, 2);
});
