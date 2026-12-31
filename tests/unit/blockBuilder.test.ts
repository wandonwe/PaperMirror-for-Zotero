import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBlocksFromPlainText } from '../../src/reader/blockBuilder';

test('plain-text fallback splits paragraphs and honors references', () => {
	const text = 'First paragraph.\n\nSecond paragraph.\n\nReferences\n\n1. A cited work.';
	const result = buildBlocksFromPlainText(text, 0, { includeReferences: false });
	assert.ok(result.blocks.some(b => b.sourceText === 'First paragraph.'));
	assert.ok(!result.blocks.some(b => b.sourceText.includes('cited work')));
});

// ---- bold-aware heading detection (spec §5) --------------------------------

import { isBoldFontName } from 'trace-pdf/structure/paragraphHeuristics';

test('isBoldFontName recognises embedded bold weights, rejects normal ones', () => {
	assert.equal(isBoldFontName('ABCDEF+TimesNewRoman-Bold'), true);
	assert.equal(isBoldFontName('Arial-BoldMT'), true);
	assert.equal(isBoldFontName('CMBX10'), true); // Computer Modern bold extended
	assert.equal(isBoldFontName('Helvetica'), false);
	assert.equal(isBoldFontName('NimbusRomNo9L-Regu'), false);
	assert.equal(isBoldFontName('Minion-Medi'), false);
	assert.equal(isBoldFontName(undefined), false);
});
