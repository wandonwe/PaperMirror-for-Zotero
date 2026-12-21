/**
 * TRACE 6.0 (iOS): the library's title sits on the same line as "…" (as in Books).
 * The system's inlineLarge title did so in the iOS 26 simulator but went on its own
 * line under the buttons on a real iPhone (2026-12-22), so the title is drawn as the
 * bar's leading item, without glass, and fades when the papers scroll under the bar.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const swift = readFileSync(join(process.cwd(), 'ios', 'PaperMirror', 'LibraryView.swift'), 'utf8');
const bar = swift.slice(swift.indexOf('private struct LibraryToolbar'), swift.indexOf('private struct ScrolledPast'));

test("the title is the bar's leading item, not the system large title", () => {
	assert.doesNotMatch(bar, /\.inlineLarge/);
	assert.match(bar, /ToolbarItem\(placement: \.topBarLeading\) \{\s*Text\("文库"\)/);
	assert.match(bar, /\.sharedBackgroundVisibility\(\.hidden\)/);
	assert.match(bar, /\.navigationBarTitleDisplayMode\(\.inline\)/);
});

test('the title goes when the papers scroll under the bar', () => {
	assert.match(bar, /\.opacity\(scrolled \? 0 : 1\)/);
	assert.match(swift, /onScrollGeometryChange/);
	assert.match(swift, /\.modifier\(ScrolledPast\(scrolled: \$scrolled\)\)/);
});
