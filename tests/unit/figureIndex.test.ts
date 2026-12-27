/** DuoLeaf 0.2: the paper's figures and tables, and what a paragraph says of them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionOf, figureIndex, mentionsOf } from '../../src/web/figureIndex';
import type { ArticlePage, PageSource, PdfBox } from '../../src/web/article';
import type { SourceBlock } from '../../src/types/models';

const cap = (sourceText: string, type: SourceBlock['type'] = 'caption') => {
	const c = captionOf({ type, sourceText });
	return c && `${c.kind}-${c.number}`;
};

test('a caption opens with its number; a sentence that opens so is none', () => {
	assert.equal(cap('Fig. 2. Axial images of a 56-year-old man.'), 'figure-2');
	assert.equal(cap('FIGURE 5. Mean plaque area'), 'figure-5');
	assert.equal(cap('Table II Imaging protocol', 'heading'), 'table-2');
	assert.equal(cap('\u25B6 Table 1 \u25B6 Tab. 1 Scan characteristics', 'paragraph'), 'table-1');
	assert.equal(cap('Table S3. Sensitivity'), 'table-S3');
	assert.equal(cap('\u56fe 3 \u5178\u578b\u75c5\u4f8b'), 'figure-3');
	assert.equal(cap('Table 1', 'paragraph'), 'table-1');
	assert.equal(cap('Figure 2 shows the aggregated bias maps'), null);
	assert.equal(cap('Table 2 lists the coefficients', 'paragraph'), null);
	assert.equal(cap('Figures 8 and 9 compare images'), null);
	assert.equal(cap('Table 8. Continued', 'table'), null);
	assert.equal(cap('Figure skating is a sport', 'paragraph'), null);
	assert.equal(cap('Fig. 2 is described below', 'paragraph'), null);
});

test('the figures a text speaks of, ranges and panels too, each once and in its order', () => {
	assert.deepEqual(mentionsOf('As in Fig. 2A and Table 1, and again in Figure 2b.'), ['figure-2', 'table-1']);
	assert.deepEqual(mentionsOf('(Figs. 3\u20135; Tables 1 and 2)'), ['figure-3', 'figure-4', 'figure-5', 'table-1', 'table-2']);
	assert.deepEqual(mentionsOf('\u89c1\u56fe 2 \u548c\u8868 1'), ['figure-2', 'table-1']);
	assert.deepEqual(mentionsOf('Table III and Fig S1'), ['table-3', 'figure-S1']);
	assert.deepEqual(mentionsOf('Supplementary Table 2 is online; the configuration 3 was stable, 2 of 5'), []);
});

let n = 0;
const make = (type: SourceBlock['type'], sourceText: string, rect: PdfBox, more: Partial<SourceBlock> = {}): SourceBlock =>
	({ id: `b${n++}`, type, sourceText, lineRectsPdf: [rect], ...more }) as SourceBlock;
const page = (
	blocks: SourceBlock[],
	pictures: PdfBox[],
	images: PdfBox[] = []
): [PageSource, ArticlePage] => [
	{ blocks, runs: [], images, edges: [], drops: [], width: 600, height: 800 },
	{ whole: false, items: pictures.map(box => ({ kind: 'picture' as const, box })), aside: new Set() }
];
const index = (...pages: [PageSource, ArticlePage][]) => figureIndex(pages.map(p => p[0]), pages.map(p => p[1]));
const PROSE = 'A paragraph of running text that is long enough to be taken for one, and that says nothing about any picture at all here.';

test('a figure is what stands over its caption, with all its panels, up to the text', () => {
	const [f, ...rest] = index(
		page(
			[
				make('paragraph', PROSE, [50, 700, 290, 780]),
				make('caption', 'Fig. 1. Two panels.', [50, 380, 290, 390]),
				make('paragraph', PROSE, [310, 100, 550, 780])
			],
			[[50, 400, 165, 520], [172, 400, 290, 520], [50, 530, 290, 640]]
		)
	);
	assert.equal(rest.length, 0);
	assert.deepEqual([f!.key, f!.page], ['figure-1', 1]);
	assert.deepEqual(f!.box, [46, 396, 294, 644]);
	assert.ok(Math.abs(f!.fraction - (1 - 644 / 800)) < 0.001);
});

test('a table is what stands under its title, every column of it; not the one beside it', () => {
	const cell = (x: number, y: number) => make('paragraph', '12.3', [x, y, x + 30, y + 10], { tableRow: Math.round((700 - y) / 14) });
	const left = [0, 1, 2, 3].flatMap(r => [50, 130, 210].map(x => cell(x, 686 - r * 14)));
	const right = [0, 1, 2, 3].flatMap(r => [320, 400].map(x => cell(x, 686 - r * 14)));
	const found = index(
		page([make('caption', 'Table 1. Left', [50, 702, 200, 712]), make('caption', 'Table 2. Right', [320, 702, 470, 712]), ...left, ...right], [])
	);
	assert.deepEqual(found.map(f => f.key), ['table-1', 'table-2']);
	assert.deepEqual(found[0]!.box.map(Math.round), [46, 640, 244, 700]);
	assert.deepEqual(found[1]!.box.map(Math.round), [316, 640, 434, 700]);
});

test('a title under its label; nothing known at the place: the room up to the text; the first of two parts', () => {
	const found = index(
		page(
			[
				make('heading', 'Table 1', [50, 600, 90, 610]),
				make('paragraph', 'Characteristics of the patients', [50, 586, 250, 596]),
				make('caption', 'Fig. 4. A drawing no part of which was read.', [310, 300, 550, 310]),
				make('paragraph', PROSE, [310, 500, 550, 780])
			],
			[[50, 400, 290, 580]]
		),
		page([make('table', 'Table 1. Continued', [50, 700, 200, 710])], [[50, 400, 290, 690]])
	);
	assert.equal(found[0]!.caption, 'Table 1 Characteristics of the patients');
	assert.deepEqual([found[0]!.page, found.length], [1, 2]);
	assert.deepEqual(found[1]!.box.map(Math.round), [306, 306, 554, 502]);
});
