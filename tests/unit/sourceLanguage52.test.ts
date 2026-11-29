import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SourceLanguageLatch } from '../../src/utils/languageDetector';

const prose = 'The scanner was evaluated with a phantom and the noise level was measured across all doses. ';

test('a thin first sample no longer freezes the source language (5.2, 审核 D-04)', () => {
	const latch = new SourceLanguageLatch();
	assert.equal(latch.resolve('(a)'), 'auto', 'nothing to go on yet');
	assert.equal(latch.isDecided, false, 'but nothing is frozen');
	assert.equal(latch.resolve(prose.repeat(3)), 'en');
	assert.equal(latch.isDecided, true);
	assert.equal(latch.resolve('本研究纳入了两百名患者。'.repeat(30)), 'en', 'kept once decided: one Chinese quote cannot flip the document');
});

test('a Chinese document is recognised from accumulated samples', () => {
	const latch = new SourceLanguageLatch();
	latch.resolve('图 1');
	assert.equal(latch.resolve('本研究纳入了两百名患者，并比较了两种成像方法的诊断准确性。'.repeat(8)), 'zh');
	assert.equal(latch.isDecided, true);
});
