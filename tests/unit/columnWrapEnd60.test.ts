/**
 * TRACE P2 (A4) · a column wraps from the end of one column to the next. On
 * 2609 p8 a reference list set in three columns came out as single lines;
 * a line in the middle of column 1 ("…Adult Patients Without") was joined to
 * the line at the same height in column 2 ("low-dose chest computed
 * tomography."), the next block in reading order. A line with more of its own column right below it is not
 * the column's end; a footnote far below does not count.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { continuityLinks } from '../../src/translation/sourceContinuity';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
let n = 0;
function line(text: string, x: number, top: number, extra: Partial<SourceBlock> = {}, lines = 1, width = 140): SourceBlock {
	const rects: Rect[] = Array.from({ length: lines }, (_, i) => [x, top - (i + 1) * 9 - 0.5, x + width, top - i * 9 - 1.5] as Rect);
	return {
		id: `b${n++}`,
		pageIndex: 7,
		order: n,
		type: 'paragraph',
		sourceText: text,
		fontSize: 7,
		column: x < 200 ? 0 : 1,
		lineRectsPdf: rects,
		boundingBox: { x, y: 792 - top, width, height: lines * 9 },
		sourceRegion: { id: `c${x}`, kind: 'body-column', boundsPdf: [x, 100, x + width, 700] },
		...extra
	} as SourceBlock;
}

test('a line in the middle of its column does not wrap to the next column', () => {
	const mid = line('Reduction for Adult Patients Without', 60, 300, { isReference: true });
	const below = line('Cardiovascular Diseases. Circulation 2002;106:388-91.', 60, 291, { isReference: true });
	const across = line('low-dose chest computed tomography.', 220, 300, { isReference: true });
	assert.deepEqual(continuityLinks([[mid, across, below]]).filter(([a]) => a === mid.id), []);
});

test('the last line of a column still wraps; a footnote far below does not stop it', () => {
	const end = line('The images were read by two radiologists who were blinded to the', 60, 200, {}, 10);
	const footnote = line('Supported by a grant from the national foundation.', 60, 60, { fontSize: 7 });
	const top = line('clinical information and to each other.', 220, 700, {}, 10);
	assert.deepEqual(continuityLinks([[end, top, footnote]]), [[end.id, top.id]]);
});
