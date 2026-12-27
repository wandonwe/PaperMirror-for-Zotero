/** Books-C · the contents read from a paper's structure. Layouts from the corpus, the words are made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentsOf, outlineBlocks, readable, wordsOf } from '../../src/web/contents';
import type { SourceBlock } from '../../src/types/models';

const SIZE = { width: 612, height: 792 };
let n = 0;
const block = (
	type: SourceBlock['type'],
	text: string,
	x: number,
	y: number,
	fontSize = 9,
	width = 230,
	height = 10
): SourceBlock => ({ id: `b${n++}`, pageIndex: 0, order: n, type, sourceText: text, fontSize, boundingBox: { x, y, width, height } } as SourceBlock);
const body = (x: number, y: number) =>
	block('paragraph', 'A paragraph of running text that is long enough to be the body of a section in a paper.', x, y, 9, 230, 80);
const titles = (pages: SourceBlock[][]) => contentsOf(pages, pages.map(() => SIZE)).map(c => c.title);

test('sections come down the left column, then the right, whatever the reading order', () => {
	const page = [block('heading', '3. Results', 320, 100, 11), body(320, 112), block('heading', '2. Methods', 50, 300, 11), body(50, 312)];
	const found = contentsOf([page], [SIZE]);
	assert.deepEqual(found.map(c => c.title), ['2. Methods', '3. Results']);
	assert.ok(Math.abs(found[0]!.fraction - 300 / 792) < 1e-9);
});

test('labels of a figure, equations, authors and running heads are not sections', () => {
	const page = (
		i: number
	) => [block('heading', 'Journal of Examples', 50, 20), body(50, 32), block('heading', `Section ${'ABC'[i]} of the paper`, 50, 200, 11), body(50, 212)];
	const first = [
		block('heading', 'A. Author, MD', 50, 60),
		body(50, 72),
		block('heading', 'Second Author', 50, 160),
		body(50, 172),
		block('heading', 'A B S T R A C T', 50, 300, 11),
		body(50, 312),
		block('heading', 'No CT: n = 5', 50, 420),
		body(50, 432),
		block('heading', 'CTA 3VD', 320, 420),
		block('heading', '100', 320, 440)
	];
	assert.deepEqual(titles([first, page(0), page(1), page(2)]), ['Abstract', 'Section A of the paper', 'Section B of the paper', 'Section C of the paper']);
});

test('nothing but an appendix opens after the references', () => {
	const page = ['Discussion', 'References', 'Methods in Oncology Reports', 'Appendix A'].flatMap((
		t,
		i
	) => [block('heading', t, 50, 60 + i * 150, 11), body(50, 72 + i * 150)]);
	assert.deepEqual(titles([page]), ['Discussion', 'References', 'Appendix A']);
});

test('a smaller heading sits under its section', () => {
	const page = [
		block('heading', 'Methods', 50, 60, 12),
		body(50, 74),
		block('heading', 'Patients', 50, 200, 9.5),
		body(50, 212),
		block('heading', 'Results', 50, 350, 12),
		body(50, 364)
	];
	assert.deepEqual(contentsOf([page], [SIZE]).map(c => c.level), [0, 1, 0]);
});

test('0.2: a heading in capitals is read as words, abbreviations of the paper stay; a heading set otherwise stays as it is', () => {
	const words = wordsOf([[
		{ type: 'paragraph', sourceText: 'We used CT and MRI in all patients. The CT was read twice; knowledge is limited.' },
		{ type: 'paragraph', sourceText: 'METHODS: Patients were asked.' }
	]]);
	assert.equal(readable('GAPS IN KNOWLEDGE', words), 'Gaps in Knowledge');
	assert.equal(readable('2. METHODS', words), '2. Methods');
	assert.equal(readable('CT AND MRI OF THE KNEE', words), 'CT and MRI of the Knee');
	assert.equal(readable('II. IMAGING PROTOCOL', words), 'II. Imaging Protocol');
	assert.equal(readable('Gaps in Knowledge', words), 'Gaps in Knowledge');
	assert.equal(readable('A U T H O R  N O T E', words), 'A U T H O R  N O T E');
	assert.equal(readable('\u7ed3\u679c\u4e0e\u8ba8\u8bba', words), '\u7ed3\u679c\u4e0e\u8ba8\u8bba');
});

test('0.2: the lines of the PDF outline are found as headings of their page, to take their translations', () => {
	const pages = [
		[{ id: 'a', type: 'heading' as const, sourceText: '1 INTRODUCTION' }, { id: 'p', type: 'paragraph' as const, sourceText: 'Methods' }],
		[{ id: 'm', type: 'heading' as const, sourceText: 'Methods' }]
	];
	assert.deepEqual(outlineBlocks([{ title: 'Introduction', page: 1 }, { title: 'Methods', page: 1 }, { title: 'Cover', page: 1 }], pages), [
		'a',
		'm',
		undefined
	]);
});

test('0.3: an affiliation in the right column above the abstract is not a section; a numbered section there is', () => {
	const page = (
		heading: string
	) => [
		block('heading', heading, 330, 200),
		body(330, 212),
		block('heading', 'Abstract', 260, 400, 11, 90),
		body(190, 412),
		block('heading', '1 Introduction', 50, 600, 11),
		body(50, 612)
	];
	assert.deepEqual(titles([page('Example Research')]), ['1 Introduction', 'Abstract'].sort((a, b) => a < b ? 1 : -1));
	assert.ok(titles([page('2 Methods')]).includes('2 Methods'));
});
