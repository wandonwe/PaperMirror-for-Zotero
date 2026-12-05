/**
 * TRACE 6.0 · after the blind set (2026-12-06) the table-range and rotated-table
 * refiners run by default; figure labels stay off until the annotations agree
 * that labels inside a figure are content. The shipped preference default and
 * the code's fallback name the same list; an empty preference turns all off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configureRefiners, DEFAULT_REFINERS, parseRefinerList } from '../../src/reader/refine/builtin';
import { clearRefiners, enabledRefinerSignature } from '../../src/reader/refine/registry';

test('table-spill and rotated-table run by default; figure-labels does not', () => {
	assert.deepEqual([...DEFAULT_REFINERS].sort(), ['rotated-table', 'table-spill']);
	assert.equal(configureRefiners(parseRefinerList(DEFAULT_REFINERS.join(','))), 'on');
	assert.match(enabledRefinerSignature(), /rotated-table@\d/);
	assert.match(enabledRefinerSignature(), /table-spill@\d/);
	assert.doesNotMatch(enabledRefinerSignature(), /figure-labels/);
	clearRefiners();
});

test('the shipped preference default is the same list', () => {
	const prefs = readFileSync(join(process.cwd(), 'prefs.js'), 'utf8');
	const m = /pref\('extensions\.zotero\.bilingualReader\.refiners', '([^']*)'\)/.exec(prefs);
	assert.ok(m, 'refiners pref declared');
	assert.deepEqual(parseRefinerList(m[1]).sort(), [...DEFAULT_REFINERS].sort());
});

test('an empty preference turns every refiner off', () => {
	assert.equal(configureRefiners(parseRefinerList('')), 'off');
	assert.equal(enabledRefinerSignature(), '');
	clearRefiners();
});
