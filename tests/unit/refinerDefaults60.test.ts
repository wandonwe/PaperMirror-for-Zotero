/**
 * TRACE 6.0 · after the validation set (then "blind set", 2026-12-06) the table-range and rotated-table
 * refiners run by default; figure labels stay off until the annotations agree
 * that labels inside a figure are content. The shipped preference default and
 * the code's fallback name the same list; an empty preference turns all off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { builtinRefiners, DEFAULT_REFINERS, parseRefinerList } from 'trace-pdf/structure/refine/builtin';
import { refinerSignature } from 'trace-pdf/structure/refine/registry';

test('table-spill and rotated-table run by default; figure-labels does not', () => {
	assert.deepEqual([...DEFAULT_REFINERS].sort(), ['rotated-table', 'table-spill']);
	const { refiners, mode } = builtinRefiners(parseRefinerList(DEFAULT_REFINERS.join(',')));
	assert.equal(mode, 'on');
	assert.match(refinerSignature(refiners), /rotated-table@\d/);
	assert.match(refinerSignature(refiners), /table-spill@\d/);
	assert.doesNotMatch(refinerSignature(refiners), /figure-labels/);
});

test('the shipped preference default is the same list', () => {
	const prefs = readFileSync(join(process.cwd(), 'prefs.js'), 'utf8');
	const m = /pref\('extensions\.zotero\.bilingualReader\.refiners', '([^']*)'\)/.exec(prefs);
	assert.ok(m, 'refiners pref declared');
	assert.deepEqual(parseRefinerList(m[1]).sort(), [...DEFAULT_REFINERS].sort());
});

test('an empty preference turns every refiner off', () => {
	const { refiners, mode } = builtinRefiners(parseRefinerList(''));
	assert.equal(mode, 'off');
	assert.equal(refinerSignature(refiners), '');
});
