import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// CI 2026-12-24: the app answered "opened" with the paper and the bars' insets before the page had an
// interface to take them; both were lost and the page stayed white, its top under the navigation bar.
test('the reader page can take the paper and the insets before it says "opened"', () => {
	const source = readFileSync('src/web/reader.ts', 'utf8');
	const opened = source.indexOf("post({ type: 'opened'");
	const bridge = source.search(/bridge[^\n]*= \{ setPaper, setInsets, setFit, setTextSize, setBeside \};\n[^\n]*\.DuoLeafReader = bridge;/);
	assert.ok(opened > 0 && bridge > 0 && bridge < opened);
	// "Back to the page last read" is asked for when the first page is drawn.
	const goTo = source.indexOf('bridge.goTo = '), draws = source.indexOf('const drawSlot = ');
	assert.ok(goTo > 0 && goTo < draws);
});

// 0.2: "follow" was both the printed leaf's place and the switch of translating while reading: scrolling the printed
// leaf did not move the translation, it switched the translating on.
test('nothing the app calls is overwritten by the rest of the interface', () => {
	const source = readFileSync('src/web/reader.ts', 'utf8');
	const early = [...source.matchAll(/^\tbridge\.(\w+) = /gm)].map(m => m[1]!);
	const rest = source.slice(source.indexOf('Object.assign(bridge, {'));
	const late = [...rest.slice(0, rest.indexOf('\n\t});')).matchAll(/^\t\t(?:async )?(\w+)(?=[:,(])/gm)].map(m => m[1]!);
	assert.ok(early.includes('moveWithLeaf') && late.includes('follow'), `${early} / ${late}`);
	assert.deepEqual(early.filter(name => late.includes(name)), []);
});
