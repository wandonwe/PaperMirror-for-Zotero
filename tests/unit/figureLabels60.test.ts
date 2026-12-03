/**
 * TRACE B1 · labels inside a figure image. The rules drop every run inside an
 * image (reason 'inside-image'), so a diagram's callouts stayed untranslated
 * (2757 p2). The refiner takes word labels back as short blocks at their own
 * place; ticks, panel letters and text larger than the body stay dropped; the
 * labels are read before the block below the figure; the overlay places a
 * label only on plain paper.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figureLabelBlocks, figureLabelRefiner, firstBelow, isLabelText, labelGroups, labelLines } from '../../src/reader/refine/figureLabels';
import { applyProposal, checkProposal } from '../../src/reader/refine/gate';
import { predictedType } from '../../src/eval/score';
import { bodyAnchorSizes, labelBackgroundIsClear, labelHalo } from '../../src/ui/strictPageReplacement';
import type { RefineInput, RefineRun } from '../../src/reader/refine/types';
import type { SourceBlock } from '../../src/types/models';

const run = (sid: number, text: string, x: number, y: number, fontSize = 6): RefineRun => ({
	sid,
	text,
	rect: [x, y, x + text.length * fontSize * 0.5, y + fontSize],
	fontSize
});

test('words are labels; ticks, panel letters, side marks and p-values are not', () => {
	for (const t of ['Tunica media', 'Basement membrane', 'cells (Media)', '100-Specificity', 'Sensitivity']) assert.ok(isLabelText(t), t);
	for (const t of ['a', '1A', 'R', 'L', '0', '20', '100', 'P < .05', 'p=0.03', 'n = 126', 'Journal Pre-proof']) assert.ok(!isLabelText(t), t);
});

test('a first letter set as its own run joins its word', () => {
	const lines = labelLines([run(1, 'p', 100, 500, 8), run(2, 'ortal vein', 104.5, 500, 8)]);
	assert.equal(lines.length, 1);
	assert.equal(lines[0]!.text, 'portal vein');
});

test('lines read on into one label; a capitalised line under another starts its own', () => {
	const groups = labelGroups(
		labelLines([
			run(1, 'Internal elastic', 129, 666),
			run(2, 'layer', 129, 660),
			run(3, 'Endothelium', 129, 653),
			run(4, 'Thickening of', 486, 522),
			run(5, 'basement membrane', 486, 516),
			run(6, 'Smooth muscle', 385, 619),
			run(7, 'cells (Media)', 385, 613)
		])
	);
	const texts = groups.map(g => g.map(l => l.text).join(' ')).sort();
	assert.deepEqual(texts, ['Endothelium', 'Internal elastic layer', 'Smooth muscle cells (Media)', 'Thickening of basement membrane']);
});

function page(): RefineInput {
	const runs: RefineRun[] = [
		run(0, 'Tunica media', 146, 603),
		run(1, 'Tunica externa', 146, 589),
		run(2, '20', 120, 560),
		run(3, 'b', 110, 700),
		run(4, 'Hypertrophic', 266, 510),
		run(5, 'remodelling', 267, 502),
		// Larger than the body: a title over a logo, not a label.
		run(6, 'Quantitative Vascular', 60, 740, 18),
		// The page's own text: a caption below the figure, and body text above it.
		run(7, 'Figure 1 Remodelling of the arterial wall.', 60, 450, 10),
		run(8, 'Body text above the figure.', 60, 720, 10)
	];
	const block = (
		id: string,
		sid: number
	): SourceBlock => ({
		id,
		pageIndex: 1,
		order: 0,
		readingIndex: sid - 7,
		type: 'paragraph',
		sourceText: runs[sid]!.text,
		sourceSpanIds: [sid],
		lineRectsPdf: [runs[sid]!.rect],
		fontSize: 10
	} as SourceBlock);
	return {
		pageIndex: 1,
		pageWidth: 612,
		pageHeight: 792,
		runs,
		blocks: [block('p1-b1', 8), block('p1-b0', 7)].map((b, i) => ({ ...b, readingIndex: i })),
		confidence: { level: 'high', points: 0, signals: {}, suspects: [], faults: [], stats: {} } as unknown as RefineInput['confidence'],
		drops: [0, 1, 2, 3, 4, 5, 6].map(sid => ({ sid, reason: 'inside-image' }))
	};
}

test('labels come back as figure-label blocks at their place, through the gate, before the caption', () => {
	const input = page();
	assert.ok(figureLabelRefiner.applies(input));
	const proposal = figureLabelRefiner.refine(input);
	assert.ok(proposal);
	assert.deepEqual(checkProposal(input, proposal), []);
	assert.deepEqual(proposal.blocks.map(b => b.sourceText), ['Tunica media', 'Tunica externa', 'Hypertrophic remodelling']);
	for (const b of proposal.blocks) {
		assert.equal(b.figureLabel, true);
		assert.equal(b.translationMode, 'translate');
		assert.equal(predictedType(b), 'figure-label');
		assert.deepEqual(
			b.imageTextRegionPdf,
			b.lineRectsPdf!.reduce((a, r) => [Math.min(a[0], r[0]), Math.min(a[1], r[1]), Math.max(a[2], r[2]), Math.max(a[3], r[3])])
		);
		assert.ok(Math.abs(b.boundingBox!.y - (792 - b.imageTextRegionPdf![3])) < 0.01, 'box measured from the top');
	}
	// Tick, panel letter and the large title stay dropped.
	assert.deepEqual(proposal.scope.sort((a, b) => a - b), [0, 1, 4, 5]);
	assert.equal(proposal.before, 'p1-b0');
	const after = applyProposal(input, proposal);
	assert.deepEqual(after.map(b => b.id), ['p1-b1', 'p1-fig-0', 'p1-fig-1', 'p1-fig-2', 'p1-b0']);
	assert.deepEqual(after.map(b => b.readingIndex), [0, 1, 2, 3, 4]);
});

test("nothing below the labels: they go after the page's own blocks", () => {
	const labels = figureLabelBlocks(page());
	assert.equal(firstBelow([], labels), undefined);
	const input = page();
	const proposal = { ...figureLabelRefiner.refine(input)!, before: undefined };
	assert.deepEqual(applyProposal(input, proposal).map(b => b.id).slice(-1), ['p1-fig-2']);
});

test('no text inside an image: not applicable', () => {
	assert.equal(figureLabelRefiner.applies({ ...page(), drops: [] }), false);
});

test("figure labels do not set the page's body size", () => {
	assert.deepEqual(bodyAnchorSizes([{ id: 'a', type: 'paragraph', fontSize: 10 }, { id: 'b', type: 'paragraph', fontSize: 6, figureLabel: true }]), [10]);
});

/** A fake canvas: white paper, black ink inside `ink`, optional grey patch. */
function canvas(ink: { left: number; top: number; width: number; height: number }, grey = false) {
	const W = 200, H = 100;
	return {
		canvas: { width: W, height: H },
		getImageData(left: number, top: number, width: number, height: number) {
			const data = new Uint8ClampedArray(width * height * 4);
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const px = left + x, py = top + y, o = (y * width + x) * 4;
					const inInk = px >= ink.left && px < ink.left + ink.width && py >= ink.top && py < ink.top + ink.height;
					const v = inInk ? 0 : grey && px < 60 ? 150 : 255;
					data[o] = data[o + 1] = data[o + 2] = v;
					data[o + 3] = 255;
				}
			}
			return { data };
		}
	} as unknown as CanvasRenderingContext2D;
}

test('a label is placed only on plain paper around it', () => {
	const line = { left: 50, top: 40, width: 40, height: 8 };
	const box = labelHalo(line, 4);
	assert.deepEqual(box, { left: 46, top: 36, width: 48, height: 16 });
	assert.equal(labelBackgroundIsClear(canvas(line), box, [line], 1), true);
	// Part of the margin is image (grey): stays original.
	assert.equal(labelBackgroundIsClear(canvas(line, true), box, [line], 1), false);
	// Off the canvas: no.
	assert.equal(labelBackgroundIsClear(canvas(line), { left: 190, top: 90, width: 20, height: 20 }, [line], 1), false);
});

test("plain paper is the page's own paper colour: a dark reading theme counts", () => {
	const line = { left: 50, top: 40, width: 40, height: 8 };
	const box = labelHalo(line, 4);
	const dark = (grey = false) =>
		({
			canvas: { width: 200, height: 100 },
			getImageData(left: number, top: number, width: number, height: number) {
				const data = new Uint8ClampedArray(width * height * 4);
				for (let i = 0; i < width * height; i++) {
					const x = left + (i % width);
					const [r, g, b] = grey && x < 60 ? [120, 120, 120] : [46, 52, 64];
					data[i * 4] = r;
					data[i * 4 + 1] = g;
					data[i * 4 + 2] = b;
					data[i * 4 + 3] = 255;
				}
				return { data };
			}
		}) as unknown as CanvasRenderingContext2D;
	assert.equal(labelBackgroundIsClear(dark(), box, [line], 1), false, 'judged against white, a dark page is never clear');
	assert.equal(labelBackgroundIsClear(dark(), box, [line], 1, [46, 52, 64]), true);
	assert.equal(labelBackgroundIsClear(dark(true), box, [line], 1, [46, 52, 64]), false);
});
