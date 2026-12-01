/**
 * 5.4: no import cycles in src/, type-only or not. The audit counted 10 (one
 * runtime: documentStyle ⇄ spanBlockBuilder; nine type-only); shared types now
 * live in their own files (spanTypes, pageState, paneTypes, furniture).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('src/ has no import cycles', () => {
	const out = execFileSync(process.execPath, ['scripts/import-cycles.cjs'], { encoding: 'utf8' });
	assert.equal(out.trim(), '', out);
});
