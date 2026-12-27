/**
 * DuoLeaf 0.2: on the quiet paper the text is turned over and the figures are not. What is a figure: pictures and
 * coloured drawings, not the paper behind the page, a panel text is set on, or a table.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PageSource, PdfBox } from '../../src/web/article';
import { colouredParts, figuresOf, hasColour, joined, withLabels } from '../../src/web/quietPaper';
import type { SourceBlock } from '../../src/types/models';

const prose = 'A paragraph long enough to be the running text of a paper, and not a word or two inside a figure.';
function page(blocks: { text: string; lines: PdfBox[]; type?: string; tableRow?: number }[], images: PdfBox[], edges: PdfBox[] = []): PageSource {
	const runs = blocks.flatMap(b => b.lines.map(rect => ({ text: b.text, rect })));
	let n = 0;
	return {
		blocks: blocks.map((b, order) =>
			({
				id: `b${order}`,
				pageIndex: 0,
				order,
				type: b.type ?? 'paragraph',
				sourceText: b.text,
				fontSize: 10,
				lineRectsPdf: b.lines,
				sourceSpanIds: b.lines.map(() => n++),
				tableRow: b.tableRow
			}) as unknown as SourceBlock
		),
		runs,
		images,
		edges,
		drops: [],
		width: 600,
		height: 800
	};
}
const text = (x: number, top: number, lines = 6): PdfBox[] => Array.from({ length: lines }, (_, i) => [x, top - i * 12 - 10, x + 240, top - i * 12] as PdfBox);

test('a picture is a figure; the scan behind a page and a panel under text are paper', () => {
	const figure: PdfBox = [320, 500, 560, 700];
	const [found] = figuresOf([
		page([{ text: prose, lines: text(40, 700) }, { text: prose, lines: text(320, 400) }], [figure, [0, 0, 600, 800], [310, 320, 570, 410]])
	]);
	const pictures = found!.boxes.filter(b => b.picture);
	assert.equal(pictures.length, 1);
	const [x0, y0, x1, y1] = pictures[0]!.box;
	assert.ok(x0 <= 320 && y0 <= 500 && x1 >= 560 && y1 >= 700 && x0 > 285, String(pictures[0]!.box));
});

test('a table is not a figure', () => {
	const rows = [0, 1, 2, 3].map(r => ({ text: `cell ${r}`, lines: [[330, 640 - r * 20, 380, 650 - r * 20] as PdfBox], tableRow: r }));
	const rules: PdfBox[] = [[320, 660, 560, 660], [320, 560, 560, 560]];
	const [found] = figuresOf([page([{ text: prose, lines: text(40, 700) }, ...rows], [], rules)]);
	assert.deepEqual(found!.boxes, []);
});

/** A white picture with one filled rectangle. */
function canvas(w: number, h: number, box: number[], rgb: number[]): Uint8ClampedArray {
	const out = new Uint8ClampedArray(w * h * 4).fill(255);
	for (let y = box[1]!; y < box[3]!; y++) for (let x = box[0]!; x < box[2]!; x++) out.set(rgb, (y * w + x) * 4);
	return out;
}

test('coloured parts of a page are found by their pixels; grey ones and specks are not', () => {
	const [part, ...rest] = colouredParts(canvas(320, 440, [200, 100, 280, 160], [30, 120, 220]), 320);
	assert.equal(rest.length, 0);
	assert.ok(part![0] <= 200 && part![1] <= 100 && part![2] >= 280 && part![3] >= 160 && part![0] >= 192, String(part));
	assert.deepEqual(colouredParts(canvas(320, 440, [200, 100, 280, 160], [120, 124, 130]), 320), []);
	assert.deepEqual(colouredParts(canvas(320, 440, [200, 100, 206, 106], [30, 120, 220]), 320), []);
	assert.equal(hasColour(canvas(100, 100, [10, 50, 90, 51], [220, 30, 30])), true, 'a curve one pixel thin');
	assert.equal(hasColour(canvas(100, 100, [10, 50, 90, 51], [30, 30, 30])), false);
});

test('panels beside each other are one figure, not across a paragraph', () => {
	const a: PdfBox = [0, 0, 100, 100], b: PdfBox = [106, 0, 200, 100], c: PdfBox = [0, 108, 200, 200];
	assert.deepEqual(joined([a, b, c], [], 10), [[0, 0, 200, 200]]);
	assert.equal(joined([a, c], [[0, 101, 200, 107]], 10).length, 2);
	// The number at a scale's end, whole; a line of the text beside it stays outside.
	assert.deepEqual(withLabels(a, [[95, 40, 110, 50], [90, 80, 130, 90]], [[90, 80, 330, 90]]), [0, 0, 112, 100]);
});

test("the quiet paper is the app's choice, not the system's: a light paper stays light by night", () => {
	const html = readFileSync('src/web/reader.html', 'utf8'), css = readFileSync('src/web/ios.css', 'utf8');
	assert.doesNotMatch(html + css, /prefers-color-scheme/);
	assert.match(html, /data-pm-paper="quiet"\] \.pm-repage > :not\(\.pm-figure-shield\)/);
});
