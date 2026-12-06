/**
 * TRACE 6.0 (B1, external review 1.2) · regions were assigned before the
 * refiners ran, so a block a refiner made had none. Sentence continuity only
 * links body blocks that own a body column when the page has any, so body
 * text the table-range refiner restored (2699 p9, 3035 p6, 3276 p3, 3285 p3)
 * was left out of continuity: "…for detecting hemodynamically" on 2699 p9
 * never reached the line that carries it on. Now the new blocks get a region
 * by the same rule; blocks that had one keep it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structureSpanPage } from '../../src/reader/pagePipeline';
import { clearRefiners, registerRefiner } from '../../src/reader/refine/registry';
import type { Refiner } from '../../src/reader/refine/types';
import type { SpanItem } from '../../src/reader/spanBlockBuilder';

/** Two columns of body text; the left one ends mid-sentence and the right one carries it on. */
function items(): SpanItem[] {
	const left: [string, number][] = [
		['Results were collected from all twelve', 700],
		['centres in the trial over two years.', 688],
		['The data were checked by a pair of', 664],
		['observers who worked apart and the', 652]
	];
	const right: [string, number][] = [['analysis followed the registered plan', 700], ['with no change to the primary outcome.', 688]];
	// Every line as wide as its column: a full last line is what lets a sentence run on.
	const at = (x: number) => ([text, y]: [string, number]): SpanItem => ({
		text,
		rect: [x, y, x + 200, y + 10] as [number, number, number, number],
		fontSize: 10
	});
	return [...left.map(at(72)), ...right.map(at(330))];
}

/**
 * A refiner that remakes the left column as two new blocks with no region, as
 * table-spill restores lines of text: the first two lines, then the rest.
 */
const remake: Refiner = {
	id: 'remake-test',
	version: 1,
	applies: () => true,
	refine: input => {
		const target = input.blocks.find(b => b.sourceText.includes('Results were'));
		if (!target) return null;
		const ids = [...(target.sourceSpanIds ?? [])].sort((a, b) => a - b);
		const part = (spans: number[], k: number) => {
			const runs = spans.map(s => input.runs.find(r => r.sid === s)!);
			return {
				id: `${target.id}-remade-${k}`,
				pageIndex: target.pageIndex,
				order: target.order,
				type: 'paragraph' as const,
				column: target.column,
				fontSize: 10,
				sourceText: runs.map(r => r.text).join(' '),
				sourceSpanIds: spans,
				lineRectsPdf: runs.map(r => r.rect)
			};
		};
		return { scope: ids, blocks: [part(ids.slice(0, 2), 0), part(ids.slice(2), 1)], note: 'remade' };
	}
};

test('a block a refiner makes owns its body column and stays in sentence continuity', () => {
	clearRefiners();
	registerRefiner(remake, { enabled: true });
	try {
		const ctx = { pageIndex: 0, includeReferences: false, referencesAlreadyStarted: false, bodyFontSize: 10, knownGutters: [306], styleReady: true };
		const on = structureSpanPage({ items: items(), pageWidth: 612, pageHeight: 792 }, { ...ctx, refine: 'on' });
		const remade = on.blocks.filter(b => b.id.includes('-remade-'));
		assert.equal(remade.length, 2, `the refiner applied: ${JSON.stringify(on.refine)}`);
		const right = on.blocks.find(b => b.sourceText.startsWith('analysis'))!;
		assert.equal(right.sourceRegion?.kind, 'body-column', 'the page has owned body text');
		for (const b of remade) assert.equal(b.sourceRegion?.kind, 'body-column', `${b.id} owns its column`);
		// The region is what continuity checks: once the page has owned body text,
		// unowned body blocks are not candidates. (On the corpus this restores eight
		// sentence links on 2699 p9, 3276 p3 and 3285 p3 and removes none.)
		const off = structureSpanPage({ items: items(), pageWidth: 612, pageHeight: 792 }, { ...ctx, refine: 'off' });
		assert.deepEqual(
			on.blocks.filter(b => !b.id.includes('-remade-')).map(b => [b.id, b.sourceRegion?.kind]),
			off.blocks.filter(b => !b.sourceText.includes('Results were')).map(b => [b.id, b.sourceRegion?.kind]),
			'other blocks keep their regions'
		);
	} finally {
		clearRefiners();
	}
});
