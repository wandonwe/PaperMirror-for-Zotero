import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentenceEnds, splitLongText } from '../../src/translation/providers/freeEngineUtils';

// Synthetic text only.
const filler = (n: number): string => 'word '.repeat(n);

test('splitLongText never cuts inside a decimal or after an abbreviation (5.2, 审核 C-P1-3)', () => {
	for (const tail of [
		'(0.5%) of patients.',
		'was 12.75 mm in the cohort.',
		'by Smith et al. in the cohort.',
		'see Fig. 2 for details.',
		'reported by J. Smith later.',
		'i.e. the same group.'
	]) {
		// Put the dangerous "." right where a 60-character cut would otherwise fall.
		const text = `${filler(10).slice(0, 52)}${tail} Next sentence here. ${filler(10)}`;
		const parts = splitLongText(text, 60);
		assert.equal(parts.join(''), text, 'nothing lost');
		for (let i = 0; i + 1 < parts.length; i++) {
			const a = parts[i]!.trimEnd(), b = parts[i + 1]!;
			assert.ok(!(/\d\.$/.test(a) && /^\d/.test(b)), `decimal cut: ${a.slice(-10)}|${b.slice(0, 10)}`);
			assert.ok(!/\b(?:al|Fig|J|i\.e)\.$/.test(a), `abbreviation cut: ${a.slice(-10)}|${b.slice(0, 10)}`);
		}
	}
});

test('sentenceEnds: real sentence ends only', () => {
	const t = 'The rate was 0.5%. It fell (P < 0.05). 研究结束。下一句 Fig. 3 shows it; et al.⟦PM0⟧ found it.';
	const ends = sentenceEnds(t).map(e => t.slice(0, e).trimEnd());
	const want = ['0.5%.', '0.05).', '研究结束。', 'shows it;', 'found it.'];
	assert.equal(ends.length, want.length, JSON.stringify(ends));
	ends.forEach((e, k) => assert.ok(e.endsWith(want[k]!), `${e} / ${want[k]}`));
});

test('an over-long sentence is cut at whitespace, never inside a word, a number or a placeholder', () => {
	const text = `${'alpha 12.345 ⟦PM12⟧ '.repeat(12)}end.`;
	const parts = splitLongText(text, 50);
	assert.equal(parts.join(''), text);
	for (const p of parts) {
		assert.ok(p.length <= 50);
		assert.ok(!/⟦[^⟧]*$/.test(p), `placeholder split: ${p}`);
		assert.ok(/\s$/.test(p) || p === parts[parts.length - 1], `cut not at whitespace: ${JSON.stringify(p.slice(-8))}`);
	}
	// No whitespace at all: hard cut that still keeps a surrogate pair whole.
	const astral = '𝑥'.repeat(40);
	for (const p of splitLongText(astral, 25)) assert.doesNotThrow(() => encodeURIComponent(p));
});
