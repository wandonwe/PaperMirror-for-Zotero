/**
 * TRACE P2 (A5) · a first-line indent is a paragraph boundary inside a
 * coalesced region. Journals that set paragraphs with no extra spacing (3384,
 * 3358, 3064) had two paragraphs joined with a space and translated and laid
 * out as one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coalesceRegions, separatorBetween } from '../../src/reader/regionCoalescer';
import type { SourceBlock } from '../../src/types/models';

type Rect = [number, number, number, number];
const SIZE = 9.5, LEAD = 11.5;
const block = (id: string, text: string, top: number, lines: number, firstX = 45): SourceBlock => {
	const rects: Rect[] = Array.from({ length: lines }, (_, i) => [i === 0 ? firstX : 45, top - (i + 1) * LEAD, 290, top - (i + 1) * LEAD + SIZE]);
	return { id, pageIndex: 0, order: 0, type: 'paragraph', sourceText: text, fontSize: SIZE, column: 0, lineRectsPdf: rects } as SourceBlock;
};

test('a finished sentence followed by an indented first line starts a new paragraph', () => {
	const a = block('a', 'The first paragraph ends here.', 700, 4);
	const b = block('b', 'The second paragraph starts indented and runs on.', 700 - 4 * LEAD, 3, 56.5);
	assert.equal(separatorBetween(a, b), '\n\n');
	const [region] = coalesceRegions([a, b]);
	assert.equal(region!.sourceText, 'The first paragraph ends here.\n\nThe second paragraph starts indented and runs on.');
	assert.equal(region!.regionParagraphs?.length, 2);
});

test('no indent, an unfinished sentence, or a far-right line stay joined', () => {
	const a = block('a', 'The first paragraph ends here.', 700, 4);
	assert.equal(separatorBetween(a, block('b', 'Flush left text.', 700 - 4 * LEAD, 3)), ' ', 'no indent');
	const open = block('a', 'The sentence goes on and', 700, 4);
	assert.equal(separatorBetween(open, block('b', 'continues on an indented line.', 700 - 4 * LEAD, 3, 56.5)), ' ', 'unfinished sentence');
	assert.equal(separatorBetween(a, block('b', 'A centred line.', 700 - 4 * LEAD, 3, 150)), ' ', 'too far to be an indent');
});
