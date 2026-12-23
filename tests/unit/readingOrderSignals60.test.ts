/**
 * TRACE 6.0 (C1, external review 4.3) · reading-order suspicion signals in
 * structure confidence. Diagnostics only: they carry no points, so a page's
 * level does not change; the fault 'reading-order' is recorded. Calibrated
 * (2026-12-06): flagged dev pages have a prose order error 78% of the time
 * (base rate 36%); on the validation set 46% (base rate 27%) — a lift, not
 * enough to route a page on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPageStructure, readingOrderSignals } from '../../src/reader/structureConfidence';
import type { SourceBlock } from '../../src/types/models';

let n = 0;
/** A block in reading order; y grows down the page (viewer space). */
const b = (text: string, x: number, y: number, extra: Partial<SourceBlock> = {}): SourceBlock =>
	({ id: `b${n}`, pageIndex: 0, order: n++, type: 'paragraph', sourceText: text, boundingBox: { x, y, width: 240, height: 60 }, ...extra }) as SourceBlock;

const SENTENCE = 'The patients were followed for a median of four years after the scan.';

test('order regression: the next block of the same column is read from above', () => {
	n = 0;
	const blocks = [b(SENTENCE, 50, 400), b('Earlier text that sits higher up in the very same column.', 50, 100)];
	assert.deepEqual(readingOrderSignals(blocks).regression, ['b0', 'b1']);
	n = 0;
	const fine = [b(SENTENCE, 50, 100), b('The next paragraph sits below it, as it should.', 50, 200), b('A second column starts back at the top.', 320, 100)];
	assert.deepEqual(readingOrderSignals(fine).regression, []);
	n = 0;
	assert.deepEqual(readingOrderSignals([b(SENTENCE, 50, 400), b('xviii', 50, 100)]).regression, [], 'a page number is not prose read in sequence');
});

test('orphan continuation: a lower-case start read after a finished sentence', () => {
	n = 0;
	assert.deepEqual(readingOrderSignals([b(SENTENCE, 50, 100), b('reported only for the knees that were seen again.', 50, 200)]).orphan, ['b0', 'b1']);
	n = 0;
	assert.deepEqual(
		readingOrderSignals([b('The results were as follows for each of the groups:', 50, 100), b('in the first group the rate was low.', 50, 200)]).orphan,
		[],
		'a colon may go on in lower case'
	);
	n = 0;
	assert.deepEqual(readingOrderSignals([b(SENTENCE, 50, 100), b('doi: 10.1053/j.ajkd.2021.07.018 published online', 50, 200)]).orphan, []);
	n = 0;
	assert.deepEqual(
		readingOrderSignals([b(SENTENCE, 50, 100), b('syngo.CT Coronary Analysis was used for all of them.', 50, 200)]).orphan,
		[],
		'a product name is not a continuation'
	);
});

test('numbering inversion: section or reference numbers going backwards', () => {
	n = 0;
	const headings = [b('3 Results', 50, 100, { type: 'heading' }), b('2.1 Patients', 50, 200, { type: 'heading' })];
	assert.deepEqual(readingOrderSignals(headings).inversion, ['b0', 'b1']);
	n = 0;
	const refs = [
		b('12. Shemesh J, Henschke CI. Ordinal scoring of coronary calcium.', 50, 100, { isReference: true, type: 'list' }),
		b('6. Mets OM, Buckens CF. Identification of chronic obstructive disease.', 50, 200, { isReference: true, type: 'list' })
	];
	assert.deepEqual(readingOrderSignals(refs).inversion, ['b0', 'b1']);
	n = 0;
	const doi = [
		b('14. Smith A. A study of something. JAMA Neurol 77(12):1524. https:// doi. org/', 50, 100, { isReference: true, type: 'list' }),
		b('10. 1001/ jamaneurol. 2020. 2658', 50, 200, { isReference: true, type: 'list' })
	];
	assert.deepEqual(readingOrderSignals(doi).inversion, [], 'a DOI broken at a line is not reference 10');
});

test('the signals record a reading-order fault without changing the level', () => {
	n = 0;
	const blocks = [b(SENTENCE, 50, 100), b('reported only for the knees that were seen again.', 50, 200)];
	const c = assessPageStructure({ blocks, breaks: [], pageWidth: 612, bodyFontSize: 10, styleReady: true });
	assert.equal(c.signals['orphan-continuation'], 1);
	assert.deepEqual(c.faults, ['reading-order']);
	assert.equal(c.points, 0);
	assert.equal(c.level, 'high');
	assert.ok(c.suspects.includes('b1'));
});
