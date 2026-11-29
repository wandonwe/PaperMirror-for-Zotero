import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structureSpanPage, type SpanPage } from '../../src/reader/pagePipeline';
import { shiftBlock, shiftRect } from '../../src/reader/pageOrigin';
import type { SpanItem } from '../../src/reader/spanBlockBuilder';

// Synthetic, masked-style geometry: letters stand in for text, no paper content.
const W = 595, H = 794, SIZE = 9.5, LEAD = 11.5;
const item = (x1: number, x2: number, baseline: number, text: string, size = SIZE): SpanItem => ({
	text,
	rect: [x1, baseline, x2, baseline + size],
	fontSize: size
});

function syntheticPage(): SpanItem[] {
	const items: SpanItem[] = [];
	items.push(item(70, 300, 760, 'Xxxxxxx Xxxxxxx xx Xxxxxxx Xxxxxxxx', 7.5)); // running head in the top band
	for (let i = 0; i < 24; i++) {
		items.push(item(70, 290, 720 - i * LEAD, `xxxxx xxxxxx xxxxxxx xxxx xx xxxxx ${i} xxxxxxx xxxx xxxxx.`));
		items.push(item(310, 530, 720 - i * LEAD, `xxxxxx xxxx xxxxx xxxxxxx xxx xxxx ${i} xxxxxxx xxxxx xxxx.`));
	}
	items.push(item(70, 330, 40, 'Xxxxxxx Xxxxxxx 0000; 00: 000–000', 7.5)); // journal footer in the bottom band
	items.push(item(520, 530, 40, '7', 7.5));
	return items;
}
const ctx = { pageIndex: 3, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: SIZE };

test('a crop box origin does not change the page structure (5.2, 审核 B-N2)', () => {
	const base: SpanPage = { items: syntheticPage(), pageWidth: W, pageHeight: H };
	const s0 = structureSpanPage(base, ctx);
	for (const origin of [[9, 9], [36, 36], [42, 47]] as [number, number][]) {
		const [ox, oy] = origin;
		const moved: SpanPage = { ...base, origin, items: base.items.map(i => ({ ...i, rect: shiftRect(i.rect, ox, oy) })) };
		const s1 = structureSpanPage(moved, { ...ctx, obstacles: [] });
		assert.deepEqual(
			s1.blocks.map(b => [b.translationMode, b.sourceText]),
			s0.blocks.map(b => [b.translationMode, b.sourceText]),
			`origin ${origin}: same blocks and modes`
		);
		// Geometry comes back in user space: the original structure, moved by the origin.
		assert.deepEqual(s1.blocks, s0.blocks.map(b => shiftBlock(b, ox, oy)), `origin ${origin}: geometry in user space`);
	}
	assert.ok(
		s0.blocks.some(b => b.translationMode === 'preserve' && /0000; 00/.test(b.sourceText)) || !s0.blocks.some(b => /0000; 00/.test(b.sourceText)),
		'the footer is furniture at origin (0, 0)'
	);
});

test('the end of a sentence on the copyright baseline is kept (5.2, 审核 B-N1)', () => {
	const items: SpanItem[] = [];
	for (let i = 0; i < 6; i++) items.push(item(88, 488, 300 - i * LEAD, `xxxxxxxxx xxxxxxxx xxxx xxxxxxx xxxxx xx xxxxxxx ${i} xxxxx xxxxxx xxxxxxxx xx`));
	// Same baseline: the last words of the paragraph, then the imprint.
	items.push(item(88, 303, 300 - 6 * LEAD, 'xxxxxxxxx xxxxxxxxxxxxxx xxxxxxxxxx xxx xxxxxxx xxxxx.'));
	items.push(item(306, 488, 300 - 6 * LEAD, '© 2020 Xxxxxxxx Xxxxxxxxxxx xx Xxxxxxx'));
	const r = structureSpanPage({ items, pageWidth: 595, pageHeight: 794 }, ctx);
	const text = r.blocks.map(b => b.sourceText).join(' ');
	assert.match(text, /xxxxxxx xxxxx\./, 'the sentence end survives');
	assert.doesNotMatch(text, /©/, 'the imprint is still dropped');
	// Furniture before an imprint is not kept.
	const doi = [item(88, 200, 100, 'doi:00.0000/xxxx.00000'), item(206, 400, 100, '© 2020 Xxxxxxxx Xxxxxxxxxxx')];
	assert.doesNotMatch(
		structureSpanPage({ items: [...items.slice(0, 6), ...doi], pageWidth: 595, pageHeight: 794 }, ctx).blocks.map(b => b.sourceText).join(' '),
		/doi:|©/
	);
});
