import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PdfChar } from 'trace-pdf/types/models';
import { detectStyleRuns } from '../../src/reader/styleDetection';

function charsOf(spec: { text: string; font?: string }[]): PdfChar[] {
	const out: PdfChar[] = [];
	for (const part of spec) {
		for (const c of part.text) {
			out.push({ c, fontName: part.font ?? 'ABCDEF+TimesNewRoman', fontSize: 10 } as unknown as PdfChar);
		}
	}
	return out;
}

test('detectStyleRuns: bold/italic spans vs a regular dominant style', () => {
	const chars = charsOf([
		{ text: 'The species ' },
		{ text: 'E. coli', font: 'ABCDEF+Times-Italic' },
		{ text: ' shows a ' },
		{ text: 'significant', font: 'ABCDEF+Times-Bold' },
		{ text: ' effect in all trials of the study.' }
	]);
	const runs = detectStyleRuns(chars);
	assert.deepEqual(runs, [{ text: 'E. coli', style: 'i' }, { text: 'significant', style: 'b' }]);
	// 整段同样式 → 不算段内跨度(块级样式另有通道)。
	assert.deepEqual(detectStyleRuns(charsOf([{ text: 'All bold heading', font: 'X+Arial-Bold' }])), []);
});
