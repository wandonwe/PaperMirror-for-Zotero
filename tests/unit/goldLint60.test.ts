/**
 * TRACE 6.0 · the blank retest (2026-12-19) agreed on blocks (F1 94.4%) but
 * not on order (τ 0.435) or types (70.2%), mostly where an annotation missed a
 * SPEC rule. `eval --lint` lists those candidates for review.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintGoldPage } from '../../src/eval/lint';
import type { GoldPage } from '../../src/eval/gold';

type R = [number, number, number, number];
const page = (blocks: { id: string; type: string; spans: number[] }[]): GoldPage =>
	({
		schema: 'pm-gold/1',
		doc: 'd',
		page: 1,
		extraction: { runs: 0, fingerprint: '' },
		status: 'corrected',
		blocks: blocks.map(b => ({ translate: true, ...b })),
		regions: [],
		ignore: []
	}) as unknown as GoldPage;
const run = (text: string, rect: R) => ({ text, rect });

test('a run-in heading split off its paragraph', () => {
	const runs = [run('Quantification.', [72, 700, 140, 710]), run('Contrast enhancement was measured', [142, 700, 400, 710])];
	const f = lintGoldPage(page([{ id: 'h', type: 'heading', spans: [0] }, { id: 'p', type: 'paragraph', spans: [1] }]), runs);
	assert.deepEqual(f.map(x => x.kind), ['run-in-heading']);
	// A heading on its own line is fine.
	const own = [run('Methods', [72, 720, 120, 730]), run('Contrast enhancement was measured', [72, 700, 400, 710])];
	assert.deepEqual(lintGoldPage(page([{ id: 'h', type: 'heading', spans: [0] }, { id: 'p', type: 'paragraph', spans: [1] }]), own), []);
});

test('legend text among figure labels typed as caption; a real caption is not', () => {
	const runs = [
		run('Sensitivity', [80, 600, 120, 608]),
		run('100-Specificity', [200, 500, 260, 508]),
		run('CTA: AUC = 0.80', [150, 550, 220, 558]),
		run('Figure 4 Value of CTP', [72, 480, 300, 490])
	];
	const f = lintGoldPage(
		page([
			{ id: 'a', type: 'figure-label', spans: [0] },
			{ id: 'b', type: 'figure-label', spans: [1] },
			{ id: 'c', type: 'caption', spans: [2] },
			{ id: 'd', type: 'caption', spans: [3] }
		]),
		runs
	);
	assert.deepEqual(f.filter(x => x.kind === 'legend-as-caption').map(x => x.blocks), [['c']]);
});

test('a table title typed as paragraph; a sentence citing a table is not', () => {
	const runs = [
		run('Table 1. Clinical characteristics', [72, 700, 300, 710]),
		run('Table 2 and Supplemental Table 3 show the results.', [72, 680, 400, 690])
	];
	const f = lintGoldPage(page([{ id: 't', type: 'paragraph', spans: [0] }, { id: 's', type: 'paragraph', spans: [1] }]), runs);
	assert.deepEqual(f.map(x => [x.kind, x.blocks[0]]), [['title-as-paragraph', 't']]);
});

test('a caption below its figure read before the figure is out of order', () => {
	const runs = [
		run('Figure 1: Threshold correlation', [72, 400, 300, 410]),
		run('Biased', [100, 500, 130, 508]),
		run('Radius (voxels)', [150, 430, 220, 438])
	];
	const f = lintGoldPage(
		page([{ id: 'c', type: 'caption', spans: [0] }, { id: 'l1', type: 'figure-label', spans: [1] }, { id: 'l2', type: 'figure-label', spans: [2] }]),
		runs
	);
	assert.deepEqual(f.map(x => x.kind), ['float-order']);
	const fixed = lintGoldPage(
		page([{ id: 'l1', type: 'figure-label', spans: [1] }, { id: 'l2', type: 'figure-label', spans: [2] }, { id: 'c', type: 'caption', spans: [0] }]),
		runs
	);
	assert.deepEqual(fixed, []);
});
