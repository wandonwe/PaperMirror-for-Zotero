/**
 * TRACE P2 (A6) · aligned display mathematics found as a table. Its fragment
 * cells are kept in the source language (they came back "untranslated" when
 * sent one by one, 3200 p641); a sentence among them is still translated; a
 * data table — short numbers, comparators, units — is not touched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFormulaFragment, preserveFormulaTables } from '../../src/reader/formulaTables';
import type { SourceBlock } from '../../src/types/models';

const cell = (tableId: string, i: number, text: string, extra: Partial<SourceBlock> = {}): SourceBlock =>
	({ id: `${tableId}-c${i}`, pageIndex: 0, order: i, type: 'paragraph', sourceText: text, tableId, ...extra }) as SourceBlock;

test('formula fragments are recognised, words are not', () => {
	for (const t of ['logSn∗ =', 'logb∗tXi', '1 ∑n n i', '→ W∗', '=1', 'h(X1, X2, . . . , Xn) ≤ h(X2, X3, . . . , Xn) + h(X1).', 'k']) {
		assert.ok(isFormulaFragment(t), t);
	}
	for (const t of ['with probability 1.', 'Adding these n inequalities', 'Lognormal', 'Distribution', 'logistic regression']) {
		assert.ok(!isFormulaFragment(t), t);
	}
});

test('a table of aligned mathematics keeps its fragments; a sentence among them is still translated', () => {
	const texts = ['1 ∑n n i', 'logSn∗ =', 'logb∗tXi', '=1', '→ W∗', 'with probability 1.', '1 n'];
	const out = preserveFormulaTables(texts.map((t, i) => cell('m', i, t)));
	for (const b of out) {
		if (b.sourceText === 'with probability 1.') assert.equal(b.translationMode, undefined, 'the sentence is translated');
		else assert.deepEqual([b.translationMode, b.preserveReason], ['preserve', 'display-formula'], b.sourceText);
	}
});

test('a data table is untouched: short numbers, comparators and units are not algebra', () => {
	const texts = [
		'BMI (kg/m²)',
		'CO (l/min)/ EF (%)',
		'21 (16;5)',
		'59 (34–74)',
		'<0.001',
		'55 ± 9',
		'HR (95% CI)',
		'1.72 (0.98–3.01)',
		'n = 126',
		'COR',
		'LOE',
		'2b'
	];
	const blocks = texts.map((t, i) => cell('d', i, t));
	assert.deepEqual(preserveFormulaTables(blocks), blocks);
});

test('blocks outside tables are never changed', () => {
	const prose = { id: 'p', pageIndex: 0, order: 0, type: 'paragraph', sourceText: 'x = y + z' } as SourceBlock;
	assert.deepEqual(preserveFormulaTables([prose]), [prose]);
});
