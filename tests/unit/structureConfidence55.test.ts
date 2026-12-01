/**
 * 5.5 · structure confidence (shadow): the signals behave as calibrated on the
 * 40-paper corpus, and observing break decisions never changes them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPageStructure, isConflictBreak, GIANT_CHARS, type ConfidenceInput } from '../../src/reader/structureConfidence';
import { decideBreak, observeBreakDecisions, shouldBreak, type BreakContext, type BreakDecision } from '../../src/reader/paragraphHeuristics';
import type { SourceBlock } from '../../src/types/models';

let n = 0;
function block(text: string, box: [number, number, number, number], extra: Partial<SourceBlock> = {}): SourceBlock {
	const [x, y, w, h] = box;
	return {
		id: `b${n++}`,
		pageIndex: 0,
		order: n,
		type: 'paragraph',
		sourceText: text,
		boundingBox: { x, y, width: w, height: h },
		lineRectsPdf: [[x, 800 - y - 10, x + w, 800 - y]],
		...extra
	} as SourceBlock;
}
const input = (blocks: SourceBlock[], over: Partial<ConfidenceInput> = {}): ConfidenceInput => ({
	blocks,
	breaks: [],
	pageWidth: 600,
	bodyFontSize: 10,
	knownGutters: [300],
	styleReady: true,
	...over
});
const prose = (words: number) => Array.from({ length: words }, (_, i) => `word${i}`).join(' ');

test('a clean page is high confidence', () => {
	const c = assessPageStructure(input([block(prose(40) + '.', [50, 100, 230, 200]), block('The next paragraph ' + prose(30) + '.', [50, 310, 230, 150])]));
	assert.equal(c.level, 'high');
	assert.equal(c.points, 0);
	assert.deepEqual(c.suspects, []);
});

test('a paragraph cut mid-sentence is a fragment; a column top or a table cell is not', () => {
	const above = block('This sentence runs on and on without an ending ' + prose(10), [50, 100, 230, 60]);
	const cut = block('continues here after the cut and finishes the thought properly.', [50, 162, 230, 40]);
	const c = assessPageStructure(input([above, cut]));
	assert.equal(c.signals.fragment, 1);
	assert.deepEqual(c.suspects.sort(), [above.id, cut.id].sort());
	// Lower-case start at the top of a column (continuing from the previous column) is normal.
	assert.equal(assessPageStructure(input([block('continues from the previous column and ends here.', [320, 80, 230, 40])])).signals.fragment, undefined);
	// Short stacked table cells ("iopamidol 370" under "Haber [54]") are not paragraphs (3332 p9).
	assert.equal(
		assessPageStructure(input([block('Haber [54] cell', [50, 100, 80, 12]), block('iopamidol 370', [50, 114, 80, 12])])).signals.fragment,
		undefined
	);
	// The block above finished its sentence: a new paragraph, not a cut.
	assert.equal(
		assessPageStructure(
			input([
				block('A finished sentence that ends properly ' + prose(5) + '.', [50, 100, 230, 60]),
				block('lower-case start of a new item that is long enough.', [50, 162, 230, 40])
			])
		).signals.fragment,
		undefined
	);
});

test('a block over the giant limit is flagged; one translated as preserved is not', () => {
	const big = block('x'.repeat(GIANT_CHARS + 1), [50, 100, 230, 600]);
	const c = assessPageStructure(input([big]));
	assert.equal(c.signals.giant, 1);
	assert.equal(c.level, 'medium');
	assert.equal(
		assessPageStructure(input([block('x'.repeat(GIANT_CHARS + 1), [50, 100, 230, 600], { translationMode: 'preserve' })])).signals.giant,
		undefined
	);
});

test('cross-gutter needs lines wholly on both sides; a full-width note or a mis-estimated gutter does not count', () => {
	const merged = block(prose(60), [50, 100, 500, 100], { lineRectsPdf: [[50, 690, 290, 700], [310, 690, 550, 700]] });
	assert.equal(assessPageStructure(input([merged])).signals['cross-gutter'], 1);
	const fullWidth = block(prose(60), [50, 100, 500, 40], { lineRectsPdf: [[50, 690, 550, 700], [50, 676, 550, 686]] });
	assert.equal(assessPageStructure(input([fullWidth])).signals['cross-gutter'], undefined, 'a table note spanning the page (2609 p6)');
	const rightColumn = block(prose(60), [301, 100, 250, 40], { lineRectsPdf: [[301, 690, 551, 700], [301, 676, 551, 686]] });
	assert.equal(
		assessPageStructure(input([rightColumn], { knownGutters: [305] })).signals['cross-gutter'],
		undefined,
		'a column block across a mis-estimated gutter (2855 p44)'
	);
});

test('private-use characters (inline math) are counted but not scored', () => {
	const c = assessPageStructure(input([block('Let p be the distribution ' + ''.repeat(20) + prose(20) + '.', [50, 100, 230, 60])]));
	assert.ok(c.stats.oddChars > 0);
	assert.equal(c.signals.encoding, undefined);
	assert.equal(c.level, 'high');
});

test('conflicting break evidence decided by one point; three such breaks make a signal', () => {
	const conflict: BreakDecision = { brk: true, score: 1, evidence: [{ reason: 'indent', weight: 3 }, { reason: 'wrapped', weight: -2 }] };
	const clear: BreakDecision = { brk: true, score: 3, evidence: [{ reason: 'indent', weight: 3 }] };
	assert.equal(isConflictBreak(conflict), true);
	assert.equal(isConflictBreak(clear), false);
	assert.equal(isConflictBreak({ brk: false, score: -1, evidence: [{ reason: 'wrapped', weight: -2 }, { reason: 'gap', weight: 1 }] }), true);
	assert.equal(assessPageStructure(input([], { breaks: [conflict, conflict] })).signals['conflict-breaks'], undefined);
	assert.equal(assessPageStructure(input([], { breaks: [conflict, conflict, conflict] })).signals['conflict-breaks'], 1);
});

test('three points make a page low; a missing document style is a signal', () => {
	const above = block('Runs on without an ending ' + prose(12), [50, 100, 230, 60]);
	const cuts = [0, 1, 2].map(i => block('continues after the cut and is long enough to count ' + i, [50, 162 + i * 42, 230, 40]));
	const chain = [above, ...cuts.map((c, i) => (i < 2 ? { ...c, sourceText: c.sourceText.replace(/\d$/, 'still unfinished') } : c))];
	const c = assessPageStructure(input(chain));
	assert.equal(c.level, 'low');
	assert.ok(c.points >= 3);
	assert.equal(assessPageStructure(input([], { styleReady: false })).signals['no-style'], 1);
});

test('observing break decisions sees each one and never changes it', () => {
	const ctx = { fontSize: 10, gap: 9, wrapped: true, indented: true } as BreakContext;
	const seen: BreakDecision[] = [];
	const inside = observeBreakDecisions(d => seen.push(d), () => [shouldBreak(ctx), shouldBreak({ ...ctx, indented: false })]);
	assert.deepEqual(inside, [decideBreak(ctx).brk, decideBreak({ ...ctx, indented: false }).brk]);
	assert.equal(seen.length, 2);
	shouldBreak(ctx);
	assert.equal(seen.length, 2, 'the observer is removed afterwards');
	assert.throws(() => observeBreakDecisions(() => {}, () => {
		throw new Error('boom');
	}));
	shouldBreak(ctx);
	assert.equal(seen.length, 2, 'and removed even when the build throws');
});
