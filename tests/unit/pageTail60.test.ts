/**
 * TRACE P2 (A3) · the sentence carried across a page is joined from where the
 * running text stops, not from a float set after it: a narrow sidebar
 * ("Abbreviations and acronyms", 2609 p2) or a short finished note under a
 * figure (2609 p7) at the end of a page's body blocks no longer hides the
 * real last paragraph. The head of the next page is not skipped for being a
 * short finished paragraph — that is how a carried sentence usually ends.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildContinuityContexts, continuityLinks } from '../../src/translation/sourceContinuity';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
let n = 0;
function body(page: number, text: string, x: number, top: number, lines: number, width = 206, extra: Partial<SourceBlock> = {}): SourceBlock {
	const rects: Rect[] = Array.from({ length: lines }, (_, i) => [x, top - (i + 1) * 11.5, x + width, top - (i + 1) * 11.5 + 9.5]);
	return {
		id: `p${page}-b${n++}`,
		pageIndex: page,
		order: n,
		type: 'paragraph',
		sourceText: text,
		fontSize: 9.5,
		column: x < 250 ? 0 : 1,
		lineRectsPdf: rects,
		boundingBox: { x, y: 792 - top, width, height: lines * 11.5 },
		sourceRegion: { id: `p${page}-col-${x}`, kind: 'body-column', boundsPdf: [x, top - lines * 11.5, x + width, top] },
		...extra
	} as SourceBlock;
}

test('a narrow sidebar after the last paragraph does not hide where the page stops', () => {
	const last = body(1, 'The scans were reconstructed with a slice thickness of', 329, 700, 12);
	const sidebar = body(1, 'ABBREVIATIONS AND ACRONYMS CI = confidence interval', 39, 400, 3, 68);
	const next = body(2, '1 mm at 0.7-mm increment were analysed by two readers.', 39, 760, 6);
	assert.deepEqual(continuityLinks([[last, sidebar], [next]]), [[last.id, next.id]]);
	// The translator gets the same join.
	assert.ok(buildContinuityContexts([next], { previous: [last, sidebar] }).get(next.id)?.before);
});

test('a short finished note under a figure at the end does not either', () => {
	const last = body(1, 'In the screening setting, conventional', 258, 495, 16);
	const note = body(1, 'The survival curves show a distinct separation.', 264, 100, 2, 186);
	const next = body(2, 'cardiovascular risk factors are not available.', 39, 760, 2);
	assert.deepEqual(continuityLinks([[last, note], [next]]), [[last.id, next.id]]);
});

test('the head of a page is not skipped for being short and finished', () => {
	const last = body(1, 'which was further', 258, 200, 10);
	const head = body(2, 'impaired in patients with diabetes.', 39, 760, 2);
	const after = body(2, 'A new paragraph follows here with more text.', 39, 700, 10);
	assert.deepEqual(continuityLinks([[last], [head, after]]), [[last.id, head.id]]);
});
