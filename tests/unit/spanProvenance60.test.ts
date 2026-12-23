/**
 * TRACE P1.6 · span provenance: every block records which text runs it was
 * built from, no run is claimed by two blocks, and the ids survive merges and
 * a crop box origin. The geometric audit could only guess at this.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { structureSpanPage, type SpanPage } from '../../src/reader/pagePipeline';
import { shiftRect } from '../../src/reader/pageOrigin';
import { auditSpanIds } from '../../src/reader/conservationAudit';
import { assignSpanIds, mergedSpanIds, spanIdsOf } from '../../src/reader/spanProvenance';
import type { SpanItem } from '../../src/reader/spanBlockBuilder';

const W = 595, H = 794, SIZE = 9.5, LEAD = 11.5;
const item = (x1: number, x2: number, baseline: number, text: string, size = SIZE): SpanItem => ({
	text,
	rect: [x1, baseline, x2, baseline + size],
	fontSize: size
});
const ctx = { pageIndex: 0, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: SIZE };

function twoColumnPage(): SpanItem[] {
	const items: SpanItem[] = [item(70, 300, 760, 'Xxxxxxx Xxxxxxx xx Xxxxxxx', 7.5)];
	for (let i = 0; i < 20; i++) {
		items.push(item(70, 290, 720 - i * LEAD, `xxxxx xxxxxx xxxxxxx xxxx xx xxxxx ${i} xxxxxxx xxxx xxxxx.`));
		items.push(item(310, 530, 720 - i * LEAD, `xxxxxx xxxx xxxxx xxxxxxx xxx xxxx ${i} xxxxxxx xxxxx xxxx.`));
	}
	return items;
}

test('helpers: ids are indices, unique and sorted; merges keep every source', () => {
	const runs = assignSpanIds([{ text: 'a' }, { text: 'b', sid: 7 }, { text: 'c' }]);
	assert.deepEqual(runs.map(r => r.sid), [0, 7, 2], 'an existing id is kept');
	assert.deepEqual(spanIdsOf([{ sid: 3 }, { sid: 1 }, { sid: 3 }, {}]), [1, 3]);
	assert.equal(spanIdsOf([{}]), undefined);
	assert.deepEqual(mergedSpanIds([{ sourceSpanIds: [4, 2] }, {}, { sourceSpanIds: [2, 9] }]), [2, 4, 9]);
});

test('every block of a page carries its runs, and no run is claimed twice', () => {
	const items = twoColumnPage();
	const r = structureSpanPage({ items, pageWidth: W, pageHeight: H }, ctx);
	assert.ok(r.blocks.length > 0);
	for (const b of r.blocks) assert.ok(b.sourceSpanIds?.length, `block ${b.id} has span ids`);
	const audit = auditSpanIds(items, r.blocks);
	assert.deepEqual(audit.multiplyOwned, []);
	assert.equal(audit.blocksWithoutIds, 0);
	// The body lines are all owned (the running head may be dropped as furniture).
	const body = items.map((_, i) => i).filter(i => i > 0);
	assert.ok(body.every(i => !audit.unowned.includes(i)), 'no body run is lost');
});

test('a crop box origin does not change which runs a block holds', () => {
	const items = twoColumnPage();
	const plain = structureSpanPage({ items, pageWidth: W, pageHeight: H }, ctx);
	const moved: SpanPage = { items: items.map(i => ({ ...i, rect: shiftRect(i.rect, 36, 36) })), pageWidth: W, pageHeight: H, origin: [36, 36] };
	const shifted = structureSpanPage(moved, ctx);
	assert.deepEqual(shifted.blocks.map(b => b.sourceSpanIds), plain.blocks.map(b => b.sourceSpanIds));
});

test('real-page fixtures: no run is claimed by two blocks, every block has ids', () => {
	const dir = join(process.cwd(), 'tests/fixtures/layout');
	const files = readdirSync(dir).filter(f => f.endsWith('.spans.json'));
	assert.ok(files.length >= 20);
	for (const f of files) {
		const page = JSON.parse(readFileSync(join(dir, f), 'utf8')) as SpanPage;
		const r = structureSpanPage({ items: page.items, pageWidth: page.pageWidth, pageHeight: page.pageHeight }, ctx);
		const audit = auditSpanIds(page.items, r.blocks);
		assert.deepEqual(audit.multiplyOwned, [], `${f}: no run in two blocks`);
		assert.equal(audit.blocksWithoutIds, 0, `${f}: every block has span ids`);
		for (const b of r.blocks) for (const id of b.sourceSpanIds!) assert.ok(id >= 0 && id < page.items.length, `${f}: id in range`);
	}
});

test('deliberate drops are recorded with their reason, and only once per run', () => {
	const items = twoColumnPage();
	// A manuscript stamp: one all-caps word at many times the body size.
	items.push(item(150, 450, 400, 'MANUSCRIPT', 77));
	const stamp = items.length - 1;
	const r = structureSpanPage({ items, pageWidth: W, pageHeight: H }, ctx);
	assert.deepEqual(r.drops.filter(d => d.sid === stamp), [{ sid: stamp, reason: 'watermark' }]);
	assert.equal(new Set(r.drops.map(d => d.sid)).size, r.drops.length, 'one record per run');
	const audit = auditSpanIds(items, r.blocks);
	assert.ok(audit.unowned.includes(stamp), 'the stamp is in no block');
	// Without an observer nothing is recorded and the blocks are the same.
	const again = structureSpanPage({ items, pageWidth: W, pageHeight: H }, ctx);
	assert.deepEqual(again.blocks.map(b => b.sourceText), r.blocks.map(b => b.sourceText));
});

test('real-page fixtures: every run left out of all blocks has a recorded reason', () => {
	const dir = join(process.cwd(), 'tests/fixtures/layout');
	let unowned = 0;
	for (const f of readdirSync(dir).filter(f => f.endsWith('.spans.json'))) {
		const page = JSON.parse(readFileSync(join(dir, f), 'utf8')) as SpanPage;
		const r = structureSpanPage({ items: page.items, pageWidth: page.pageWidth, pageHeight: page.pageHeight }, ctx);
		const reasons = new Set(r.drops.map(d => d.sid));
		const audit = auditSpanIds(page.items, r.blocks);
		unowned += audit.unowned.length;
		const silent = audit.unowned.filter(i => page.items[i]!.text.trim() && !reasons.has(i));
		assert.deepEqual(silent, [], `${f}: unowned runs without a reason`);
	}
	assert.ok(unowned > 0, 'the fixtures do drop some runs');
});

test('a copyright line and a stray glyph are recorded as boilerplate and fragment', () => {
	const items = twoColumnPage();
	items.push(item(70, 290, 60, '© 2021 Elsevier Inc. All rights reserved.', 7));
	const copyright = items.length - 1;
	items.push(item(450, 455, 300, '∗'));
	const glyph = items.length - 1;
	const r = structureSpanPage({ items, pageWidth: W, pageHeight: H }, ctx);
	const reasonOf = (sid: number) => r.drops.find(d => d.sid === sid)?.reason;
	assert.equal(reasonOf(copyright), 'boilerplate');
	assert.equal(reasonOf(glyph), 'fragment');
});
