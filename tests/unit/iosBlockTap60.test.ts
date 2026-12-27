/**
 * TRACE 6.0 (iOS M4c): tapping a paragraph on the phone (no hover): the
 * smallest box under the finger, the right kind (translated, kept because it
 * did not fit, failed, not yet translated), the original shown in place while
 * the sheet is open and the translation back after.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenForTaps, ownerBlock, pdfAreas, pickBlock, tapMessage, type TapMessage } from '../../src/web/blockTap';

test('the smallest box under the finger wins: a cell, not its table; a near miss within 4 px counts', () => {
	const boxes = [
		{ id: 'table', left: 0, top: 0, width: 300, height: 200 },
		{ id: 'cell', left: 10, top: 10, width: 80, height: 20 },
		{ id: 'para', left: 0, top: 300, width: 300, height: 60 }
	];
	assert.equal(pickBlock(boxes, 20, 15)?.id, 'cell');
	assert.equal(pickBlock(boxes, 200, 100)?.id, 'table');
	assert.equal(pickBlock(boxes, 150, 297)?.id, 'para');
	assert.equal(pickBlock(boxes, 150, 250), undefined);
	assert.equal(pickBlock([{ id: 'empty', left: 0, top: 0, width: 0, height: 0 }], 0, 0), undefined);
});

test('the sheet says why the page shows the original: did not fit (with the reason), failed, or not yet', () => {
	const base = { page: 2, id: 'b', blockType: 'paragraph', source: ' Source text. ' };
	assert.deepEqual(tapMessage({ ...base, shown: '译文', unfit: false }), {
		type: 'block',
		page: 2,
		id: 'b',
		blockType: 'paragraph',
		kind: 'translated',
		source: 'Source text.',
		translation: '译文'
	});
	assert.equal(tapMessage({ ...base, shown: '译文', unfit: true, mark: { kind: 'unfit', reason: '可用宽度不足' } }).reason, '可用宽度不足');
	assert.equal(tapMessage({ ...base, shown: '译文', unfit: true, mark: { kind: 'unfit', reason: '可用宽度不足' } }).kind, 'unfit');
	const failed = tapMessage({ ...base, shown: '', unfit: false, mark: { kind: 'failed', reason: null } });
	assert.equal(failed.kind, 'failed');
	assert.equal(failed.translation, '');
	assert.equal(tapMessage({ ...base, shown: '  ', unfit: false }).kind, 'original');
});

/** Just enough DOM: a root that takes listeners, one page, its block nodes. */
function fakePage(failed: unknown[] = []) {
	const peeks: Array<[string[], boolean]> = [];
	const node = (id: string, rect: { left: number; top: number; width: number; height: number }, text: string, attrs: Record<string, string> = {}) => ({
		getAttribute: (n: string) => (n === 'data-pm-block' ? id : attrs[n] ?? null),
		hasAttribute: (n: string) => n in attrs,
		getBoundingClientRect: () => rect,
		textContent: text
	});
	const nodes = [
		node('p1', { left: 0, top: 0, width: 200, height: 50 }, '\u7b2c\u4e00\u6bb5\u8bd1\u6587'),
		node('p2', { left: 0, top: 100, width: 200, height: 50 }, '\u653e\u4e0d\u4e0b\u7684\u8bd1\u6587', { 'data-pm-unfit': 'true' })
	];
	const mark = {
		getAttribute: (n: string) =>
			({ 'data-pm-kept': 'unfit', 'data-pm-reason': '\u53ef\u7528\u9ad8\u5ea6\u4e0d\u8db3' } as Record<string, string>)[n] ?? null
	};
	const page = {
		getAttribute: (n: string) => (n === 'data-pm-page' ? '0' : null),
		querySelectorAll: (sel: string) => (sel.includes('pm-kept-mark') ? failed : nodes),
		querySelector: (
			sel: string
		) => (sel.includes('p2')
			? mark
			: (failed as { getAttribute(n: string): string | null }[]).find(m => sel.includes(m.getAttribute('data-pm-mark-for') ?? '-')) ?? null),
		pmPeek: (ids: string[], on: boolean) => peeks.push([ids, on])
	};
	const listeners = new Map<string, (e: unknown) => void>();
	const root = { addEventListener: (t: string, f: (e: unknown) => void) => listeners.set(t, f) };
	const target = { closest: () => page };
	const fire = (type: string, e: Record<string, unknown>) => listeners.get(type)?.({ target, ...e });
	const tap = (x: number, y: number) => fire('click', { clientX: x, clientY: y });
	return { root, tap, fire, peeks };
}
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

test('a tap shows the original in place and tells the app; unpeek (sheet closed) puts the translation back', async () => {
	const { root, tap, peeks } = fakePage();
	const sent: TapMessage[] = [];
	const unpeek = listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: `source of ${id}`, type: 'paragraph' }), m => sent.push(m));
	tap(50, 20);
	await tick();
	assert.equal(sent[0]?.kind, 'translated');
	assert.equal(sent[0]?.source, 'source of p1');
	// Where it stands, for the card that points at it (iPad).
	assert.equal(sent[0]?.rect?.length, 4);
	assert.ok(sent[0]!.rect![2] > 0 && sent[0]!.rect![3] > 0);
	assert.equal(sent[0]?.page, 1);
	assert.deepEqual(peeks, [[['p1'], true]]);
	// A kept paragraph already shows its original: no peek, the reason goes to the sheet.
	tap(50, 120);
	await tick();
	assert.equal(sent[1]?.kind, 'unfit');
	assert.equal(sent[1]?.reason, '\u53ef\u7528\u9ad8\u5ea6\u4e0d\u8db3');
	assert.equal(sent[1]?.translation, '\u653e\u4e0d\u4e0b\u7684\u8bd1\u6587');
	assert.deepEqual(peeks, [[['p1'], true], [['p1'], false]]);
	unpeek();
	assert.equal(peeks.length, 2);
	tap(50, 20);
	await tick();
	unpeek();
	assert.deepEqual(peeks.slice(2), [[['p1'], true], [['p1'], false]]);
	// Between paragraphs: nothing.
	tap(50, 75);
	await tick();
	assert.equal(sent.length, 3);
});

test('a paragraph the service returned nothing for can be tapped too: its source, and no translation', async () => {
	const failedMark = {
		getAttribute: (n: string) => ({ 'data-pm-mark-for': 'p3', 'data-pm-kept': 'failed', 'data-pm-width': '100' } as Record<string, string>)[n] ?? null,
		hasAttribute: () => false,
		// The page is drawn at twice the size it was laid out for.
		getBoundingClientRect: () => ({ left: 0, top: 200, width: 14, height: 80 }),
		style: { height: '40px' },
		textContent: ''
	};
	const { root, tap, fire, peeks } = fakePage([failedMark]);
	const sent: TapMessage[] = [];
	let empty = 0;
	listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: `source of ${id}`, type: 'paragraph' }), m => sent.push(m), {
		onEmptyTap: () => empty++,
		holdMs: 10
	});
	tap(190, 230);
	await tick();
	assert.equal(empty, 0, 'the bars stay');
	assert.equal(sent[0]?.id, 'p3');
	assert.equal(sent[0]?.source, 'source of p3');
	assert.equal(sent[0]?.translation, '');
	assert.notEqual(sent[0]?.kind, 'translated');
	fire('pointerdown', { clientX: 190, clientY: 230, isPrimary: true });
	await tick(30);
	assert.equal(peeks.length, 0, 'it shows its original already');
	tap(260, 230);
	assert.equal(empty, 1, 'beside it: the bars');
});

test('0.2: a paragraph left as printed on a picture opens its card, with its translation and the reason', async () => {
	const mark = {
		getAttribute: (n: string) =>
			({ 'data-pm-mark-for': 'p4', 'data-pm-kept': 'unfit', 'data-pm-reason': 'on a picture', 'data-pm-width': '100' } as Record<string, string>)[n] ??
				null,
		hasAttribute: () => false,
		getBoundingClientRect: () => ({ left: 0, top: 200, width: 7, height: 40 }),
		style: { height: '40px' },
		textContent: ''
	};
	const { root, tap } = fakePage([mark]);
	const sent: TapMessage[] = [];
	listenForTaps(root as unknown as HTMLElement, () => ({ text: 'the source', type: 'paragraph', translation: '\u8bd1\u6587' }), m => sent.push(m), {});
	tap(60, 220);
	await tick();
	assert.deepEqual([sent[0]?.id, sent[0]?.kind, sent[0]?.source, sent[0]?.translation], ['p4', 'unfit', 'the source', '\u8bd1\u6587']);
});

test('M5b: a hold shows the original in place until the finger lifts — no sheet; moving 8 px is a scroll, not a hold', async () => {
	const { root, fire, peeks } = fakePage();
	const sent: TapMessage[] = [];
	let holds = 0;
	listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: id, type: 'paragraph' }), m => sent.push(m), { holdMs: 20, onHold: () => holds++ });
	fire('pointerdown', { clientX: 50, clientY: 20, isPrimary: true });
	await tick(40);
	assert.deepEqual(peeks, [[['p1'], true]]);
	assert.equal(holds, 1);
	fire('pointerup', {});
	assert.deepEqual(peeks, [[['p1'], true], [['p1'], false]]);
	fire('click', { clientX: 50, clientY: 20 }); // the click that ends a hold opens nothing
	await tick();
	assert.equal(sent.length, 0);
	fire('pointerdown', { clientX: 50, clientY: 20, isPrimary: true });
	fire('pointermove', { clientX: 50, clientY: 32 });
	await tick(40);
	assert.equal(peeks.length, 2, 'a scroll is not a hold');
	// A kept paragraph shows its original already: no hold.
	fire('pointerdown', { clientX: 50, clientY: 120, isPrimary: true });
	await tick(40);
	assert.equal(peeks.length, 2);
});

test('M5b: a double tap zooms to the paragraph (no sheet); one tap opens the sheet after the double-tap wait, the paragraph moved up first', async () => {
	const { root, tap } = fakePage();
	const sent: TapMessage[] = [], zooms: unknown[] = [], moved: string[] = [];
	(globalThis as { window?: unknown }).window = { scrollX: 0, scrollY: 100 };
	listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: id, type: 'paragraph' }), m => sent.push(m), {
		doubleTapMs: 30,
		onDoubleTap: box => zooms.push(box),
		scrollIntoUpperHalf: async node => void moved.push(String(node.getAttribute('data-pm-block')))
	});
	tap(50, 20);
	tap(52, 22);
	await tick(60);
	assert.deepEqual(zooms, [{ x: 0, y: 100, width: 200, height: 50 }]);
	assert.equal(sent.length, 0);
	tap(50, 20);
	await tick(10);
	assert.equal(sent.length, 0, 'waits for a possible second tap');
	await tick(50);
	assert.equal(sent.length, 1);
	assert.deepEqual(moved, ['p1']);
	delete (globalThis as { window?: unknown }).window;
});

test('a paragraph the overlay split off (<id>::pN) is found in its page block, as in the plugin', () => {
	const blocks = [{ id: 'page-0-region-3', sourceText: 'whole' }, { id: 'page-0-region-4', sourceText: 'other' }];
	assert.equal(ownerBlock(blocks, 'page-0-region-3::p0')?.sourceText, 'whole');
	assert.equal(ownerBlock(blocks, 'page-0-region-4')?.sourceText, 'other');
	assert.equal(ownerBlock(blocks, 'page-0-region-9::p1'), undefined);
});

test("Books-B: a tap beside the paragraphs, or on a page not translated yet, is the bars' tap; one on a paragraph is not", async () => {
	const { root, tap, fire } = fakePage();
	const sent: TapMessage[] = [];
	let empty = 0;
	listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: id, type: 'paragraph' }), m => sent.push(m), { onEmptyTap: () => empty++ });
	tap(50, 75);
	fire('click', { clientX: 50, clientY: 20, target: { closest: () => null } });
	assert.equal(empty, 2);
	tap(50, 20);
	await tick();
	assert.equal(empty, 2);
	assert.equal(sent.length, 1);
});

test('where a paragraph is printed: its lines as one area, and one more for each column it runs on into', () => {
	const left = [[50, 100, 290, 110], [50, 88, 290, 98], [50, 76, 200, 86]], right = [[310, 700, 550, 710], [310, 688, 550, 698]];
	assert.deepEqual(pdfAreas(left), [[50, 76, 290, 110]]);
	assert.deepEqual(pdfAreas([...left, ...right]), [[50, 76, 290, 110], [310, 688, 550, 710]]);
	// Further down the same column, past a figure.
	assert.equal(pdfAreas([[50, 700, 290, 710], [50, 300, 290, 310]]).length, 2);
	assert.deepEqual(pdfAreas([[0, 0, 0, 10], [NaN, 0, 5, 5]]), []);
});

test('an open book: the app is told where the paragraph is printed, and the translation stays', async () => {
	const { root, tap, peeks } = fakePage();
	const sent: TapMessage[] = [];
	let beside = true;
	listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: `source of ${id}`, type: 'paragraph' }), m => sent.push(m), {
		beside: () => beside,
		areas: (_page, id) => (id === 'p1' ? [[50, 76, 290, 110]] : [])
	});
	tap(50, 20);
	await tick();
	assert.deepEqual(sent[0]?.pdfRects, [[50, 76, 290, 110]]);
	assert.deepEqual(peeks, []);
	beside = false;
	tap(50, 20);
	await tick();
	assert.deepEqual(peeks, [[['p1'], true]]);
	tap(50, 120);
	await tick();
	assert.equal('pdfRects' in sent[2]!, false);
	assert.equal('figures' in sent[0]!, false);
});

test('0.2: the app is told which figures of other pages the paragraph speaks of', async () => {
	const { root, tap } = fakePage();
	const sent: TapMessage[] = [];
	listenForTaps(
		root as unknown as HTMLElement,
		(_p, id) => ({ text: id, type: 'paragraph', figures: id === 'p1' ? ['figure-2', 'table-1'] : [] }),
		m => sent.push(m)
	);
	tap(50, 20);
	await tick();
	tap(50, 120);
	await tick();
	assert.deepEqual(sent.map(m => m.figures), [['figure-2', 'table-1'], undefined]);
});
