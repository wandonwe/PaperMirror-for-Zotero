/**
 * TRACE 6.0 (iOS reading view): a page set in one column. What is not text is
 * cut out as a picture, and nothing is missing: every run is in one or the other.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { articleAudit, articleOf, type PageSource, type PdfBox } from '../../src/web/article';
import { entriesOf, missingBlocks, pageFailure, passageText } from '../../src/web/articleView';
import type { SourceBlock } from '../../src/types/models';

type Run = { text: string; rect: PdfBox };

/** A page from lines of text: blocks of [type, x, top y, line count, words], and loose runs. PDF y goes up. */
function page(
	blocks: {
		id: string;
		type?: SourceBlock['type'];
		x: number;
		y: number;
		lines?: number;
		w?: number;
		text: string;
		size?: number;
		extra?: Partial<SourceBlock>;
	}[],
	loose: Run[] = [],
	more: Partial<PageSource> = {}
): PageSource {
	const runs: Run[] = [];
	const made = blocks.map((b, order) => {
		const rects: PdfBox[] = [], ids: number[] = [];
		for (let i = 0; i < (b.lines ?? 1); i++) {
			const rect: PdfBox = [b.x, b.y - i * 12 - 10, b.x + (b.w ?? 240), b.y - i * 12];
			rects.push(rect);
			ids.push(runs.length);
			runs.push({ text: `${b.text} ${i}`, rect });
		}
		return {
			id: b.id,
			pageIndex: 0,
			order,
			type: b.type ?? 'paragraph',
			sourceText: b.text,
			fontSize: b.size ?? 10,
			lineRectsPdf: rects,
			sourceSpanIds: ids,
			...b.extra
		} as unknown as SourceBlock;
	});
	runs.push(...loose);
	return { blocks: made, runs, images: [], edges: [], drops: [], width: 595, height: 792, ...more };
}
const kinds = (p: ReturnType<typeof articleOf>[number]) => p.items.map(i => (i.kind === 'text' ? i.id : 'picture'));
const words = 'Running text that goes on for a line or so and ends here.';

test('a figure, its labels and its caption: one picture above the caption, in the order of the column', () => {
	const src = page(
		[
			{ id: 'left', x: 50, y: 700, lines: 40, text: words },
			{ id: 'label', x: 330, y: 640, w: 30, text: 'Dose' },
			{ id: 'cap', type: 'caption', x: 305, y: 480, lines: 2, text: 'Fig. 1 Dose and response' },
			{ id: 'right', x: 305, y: 440, lines: 20, text: words }
		],
		[{ text: '0.5', rect: [340, 520, 352, 528] }, { text: '1.0', rect: [420, 520, 432, 528] }],
		{ images: [[320, 530, 530, 690]] }
	);
	const [p] = articleOf([src]);
	assert.deepEqual(kinds(p!), ['left', 'picture', 'cap', 'right'], 'the word inside the figure is not a paragraph');
	assert.deepEqual({ ...articleAudit(src, p!), text: 0 }, { text: 0, pictures: 11, lost: 0, aside: 0 });
});

test('a formula between two paragraphs is cut out with its number', () => {
	const src = page(
		[{ id: 'a', x: 50, y: 700, lines: 4, w: 495, text: words }, { id: 'b', x: 50, y: 590, lines: 4, w: 495, text: words }],
		[{ text: 'E = mc²', rect: [240, 620, 330, 632] }, { text: '(3)', rect: [525, 620, 545, 632] }]
	);
	const [p] = articleOf([src]);
	assert.deepEqual(kinds(p!), ['a', 'picture', 'b']);
	const box = (p!.items[1] as { box: PdfBox }).box;
	assert.ok(box[0] <= 240 && box[2] >= 545, 'one picture for the line');
	assert.equal(articleAudit(src, p!).lost, 0);
});

test('two tables with a paragraph between them stay two pictures', () => {
	const row = (y: number): Run[] => [60, 160, 260].map(x => ({ text: '12.5', rect: [x, y, x + 25, y + 9] as PdfBox }));
	const src = page([{ id: 'mid', x: 50, y: 560, lines: 2, text: words }], [...row(600), ...row(588), ...row(575), ...row(520), ...row(508)]);
	const [p] = articleOf([src]);
	assert.deepEqual(kinds(p!), ['picture', 'mid', 'picture']);
	assert.equal(articleAudit(src, p!).lost, 0);
});

test('the page number and what the pipeline left out on purpose are not shown', () => {
	const src = page(
		[{ id: 'a', x: 50, y: 700, lines: 4, text: words }],
		[{ text: '17', rect: [290, 90, 300, 100] }, { text: 'Downloaded from', rect: [10, 300, 20, 500] }],
		{ drops: [{ sid: 5, reason: 'sideways' }] }
	);
	const [p] = articleOf([src]);
	assert.deepEqual(kinds(p!), ['a']);
	assert.equal(articleAudit(src, p!).aside, 16);
});

test('a page without paragraphs is shown as printed', () => {
	const [p] = articleOf([page([], [{ text: 'Table', rect: [50, 600, 90, 610] }])]);
	assert.equal(p!.whole, true);
	assert.deepEqual((p!.items[0] as { box: PdfBox }).box, [0, 0, 595, 792]);
});

test('a sentence that goes on past a figure is joined to its first half, the figure after it', () => {
	const src = page(
		[
			{ id: 'a', x: 50, y: 700, lines: 45, text: 'The first half of a sentence that' },
			{ id: 'cap', type: 'caption', x: 305, y: 500, text: 'Fig. 2 A scan' },
			{ id: 'b', x: 305, y: 470, lines: 20, text: 'goes on in the next column.' }
		],
		[],
		{ images: [[310, 520, 540, 700]] }
	);
	const [p] = articleOf([src], [['a', 'b']]);
	assert.deepEqual(kinds(p!), ['a', 'b', 'picture', 'cap']);
	const entries = entriesOf([p!], [src.blocks], () => ({ height: 792, bottom: 0 }));
	const first = entries[0]!;
	assert.equal(first.kind === 'paragraph' && first.paragraph.passages.length, 2);
	assert.deepEqual(entries.map(e => e.kind), ['paragraph', 'picture', 'paragraph']);
});

test('the paper opens with its title; the journal above it comes after the page', () => {
	const src = page([
		{ id: 'journal', x: 50, y: 720, text: 'Journal of Examples' },
		{ id: 'title', type: 'title', x: 50, y: 680, lines: 2, w: 480, size: 20, text: 'A Title of a Paper' },
		{ id: 'a', x: 50, y: 600, lines: 5, w: 480, text: words }
	]);
	const pages = articleOf([src]), entries = entriesOf(pages, [src.blocks], () => ({ height: 792, bottom: 0 }));
	assert.deepEqual(entries.map(e => (e.kind === 'paragraph' ? `${e.paragraph.kind}:${e.paragraph.passages[0]!.block.id}` : e.kind)), [
		'title:title',
		'text:a',
		'caption:journal'
	]);
});

test('a block of several paragraphs is given its translation paragraph by paragraph, or whole to the first', () => {
	assert.equal(passageText({ part: 1, parts: 2 }, '一\n\n二'), '二');
	assert.equal(passageText({ part: 0, parts: 3 }, '一\n\n二'), '一\n二');
	assert.equal(passageText({ part: 1, parts: 3 }, '一\n\n二'), '');
	assert.equal(passageText({ part: 0, parts: 1 }, undefined), undefined);
});

test('a page with paragraphs the service returned nothing for says which, and why a whole page failed', () => {
	const b = (
		id: string,
		sourceText: string,
		extra: Partial<SourceBlock> = {}
	): SourceBlock => ({ id, pageIndex: 0, order: 0, type: 'paragraph', sourceText, ...extra } as SourceBlock);
	const blocks = [
		b('a', 'A sentence of the paper.'),
		b('b', 'Another one of them.'),
		b('c', 'Kept as it is.', { translationMode: 'preserve' }),
		b('d', 'https://doi.org/10.1000/xyz')
	];
	assert.deepEqual(missingBlocks({ blocks, translations: new Map([['a', '一句。'], ['b', ' ']]) }), ['b'], 'neither what is kept on purpose nor an address');
	assert.deepEqual(['RATE_LIMITED', 'TIMEOUT', 'NETWORK', 'BAD_RESPONSE'].map(pageFailure), ['busy', 'offline', 'offline', 'pageFailed']);
});
