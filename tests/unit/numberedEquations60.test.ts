/** TRACE 6.0 item 6 · numbered display equations and inline radicals (3132 p4). Positions follow the paper; the words are made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numberedEquations } from '../../src/reader/displayFormula';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import { groupIntoRows, type SpanItem } from '../../src/reader/spanBlockBuilder';

const run = (text: string, x: number, y: number, x2: number, size = 10): SpanItem => ({ text, rect: [x, y, x2, y + size], fontSize: size });
const equation = (
	y: number,
	no: string,
	x = 90
): SpanItem[] => [
	run('M', x, y, x + 9),
	run('=', x + 14, y, x + 21),
	run('det (', x + 26, y - 7, x + 46),
	run('1', x + 34, y + 7, x + 40),
	run('B', x + 47, y - 7, x + 54),
	run(')', x + 55, y - 7, x + 58),
	run('+', x + 64, y, x + 71),
	run('N', x + 76, y, x + 84),
	run(no, 272, y, 288)
];

test('a numbered equation is its connected symbols; the number is kept apart', () => {
	const items = [
		run('The inverse of the matrix is first computed as follows:', 46, 540, 288),
		...equation(507, '(2)'),
		run('where the determinant is given by the product:', 46, 475, 240)
	];
	const [found, ...rest] = numberedEquations(items);
	assert.equal(rest.length, 0);
	assert.equal(found!.number.text, '(2)');
	assert.equal(found!.members.length, 8);
});

test('a number in running text, a sentence with a formula and a list label are not equations', () => {
	assert.equal(numberedEquations([run('as shown in x =', 46, 500, 110), run('(5)', 113, 500, 126), run('and used below', 130, 500, 200)]).length, 0);
	assert.equal(
		numberedEquations([
			run('for every value of', 46, 500, 130),
			run('x', 134, 500, 139),
			run('=', 142, 500, 149),
			run('2 + 3', 152, 500, 175),
			run('(5)', 272, 500, 288)
		]).length,
		0
	);
	assert.equal(numberedEquations([run('(2)', 46, 500, 60), run('the second of the points', 66, 500, 200)]).length, 0);
});

test('a radical sign is read with its radicand, not with the row above', () => {
	const above = [run('The deviation of', 317, 725, 400), run('both can be calculated', 441, 725, 550)];
	const below = [run('as', 307, 711, 317), run('√', 320, 720, 329), run('Var', 329, 711, 344), run('(x), respectively. To evaluate the', 345, 711, 550)];
	const rows = groupIntoRows([...above, ...below]).map(r => r.map(i => i.text).join(' '));
	assert.deepEqual(rows, ['The deviation of both can be calculated', 'as √ Var (x), respectively. To evaluate the']);
});

interface PageFixture {
	pageWidth: number;
	pageHeight: number;
	items: [string, number, number, number, number, number][];
}

test('equations do not make a table of the page: the text beside them stays in paragraphs (3132 p4)', () => {
	const page = JSON.parse(readFileSync('tests/fixtures/equations-3132-p4.json', 'utf8')) as PageFixture;
	const items: SpanItem[] = page.items.map(([text, x, y, x2, y2, fontSize]) => ({ text, rect: [x, y, x2, y2], fontSize }));
	const { blocks, drops } = structureSpanPage(
		{ items, pageWidth: page.pageWidth, pageHeight: page.pageHeight },
		{ pageIndex: 3, includeReferences: false, referencesAlreadyStarted: false, bodyFontSize: 10, knownGutters: [297], paragraphIndent: 9.5 }
	);
	const equations = blocks.filter(b => /-equation-\d+$/.test(b.id));
	assert.equal(equations.length, 6);
	assert.ok(equations.every(b => b.translationMode === 'preserve'));
	const prose = (t: string) => (t.match(/(?:^|\s)\p{Ll}{2,}(?=[\s,.]|$)/gu) ?? []).length >= 4;
	// Before: seven lines of the right column were cells, one line each.
	assert.deepEqual(blocks.filter(b => b.tableId && b.translationMode !== 'preserve' && prose(b.sourceText)).map(b => b.sourceText), []);
	// No translated text lies over an equation, on either side of it.
	for (const e of equations) {
		const E = e.boundingBox!;
		for (const b of blocks) {
			const B = b.boundingBox;
			if (!B || b.translationMode === 'preserve' || b.tableId) continue;
			const apart = B.x >= E.x + E.width || B.x + B.width <= E.x || B.y >= E.y + E.height - 3 || B.y + B.height <= E.y + 3;
			assert.ok(apart, `${b.id} lies over ${e.id}`);
		}
	}
	// Every run is held once, or was left out for a reason on record.
	const held = blocks.flatMap(b => b.sourceSpanIds ?? []);
	assert.equal(held.length, new Set(held).size);
	const noted = new Set([...held, ...drops!.map(d => d.sid)]);
	assert.deepEqual(items.filter((_, i) => !noted.has(i)).map(i => i.text), []);
	assert.ok(items.length - held.length <= 5);
});
