/**
 * TRACE 6.0 (iOS M4c): tapping a paragraph on the phone (no hover): the
 * smallest box under the finger, the right kind (translated, kept because it
 * did not fit, failed, not yet translated), the original shown in place while
 * the sheet is open and the translation back after.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenForTaps, ownerBlock, pickBlock, tapMessage, type TapMessage } from '../../src/web/blockTap';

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

/** Just enough DOM: a root that takes a click listener, one page, its block nodes. */
function fakePage() {
	const peeks: Array<[string[], boolean]> = [];
	const node = (id: string, rect: { left: number; top: number; width: number; height: number }, text: string, attrs: Record<string, string> = {}) => ({
		getAttribute: (n: string) => (n === 'data-pm-block' ? id : attrs[n] ?? null),
		hasAttribute: (n: string) => n in attrs,
		getBoundingClientRect: () => rect,
		textContent: text
	});
	const nodes = [
		node('p1', { left: 0, top: 0, width: 200, height: 50 }, '第一段译文'),
		node('p2', { left: 0, top: 100, width: 200, height: 50 }, '放不下的译文', { 'data-pm-unfit': 'true' })
	];
	const mark = { getAttribute: (n: string) => ({ 'data-pm-kept': 'unfit', 'data-pm-reason': '可用高度不足' } as Record<string, string>)[n] ?? null };
	const page = {
		getAttribute: (n: string) => (n === 'data-pm-page' ? '0' : null),
		querySelectorAll: () => nodes,
		querySelector: (sel: string) => (sel.includes('p2') ? mark : null),
		pmPeek: (ids: string[], on: boolean) => peeks.push([ids, on])
	};
	let listener: ((e: unknown) => void) | undefined;
	const root = { addEventListener: (_t: string, f: (e: unknown) => void) => (listener = f) };
	const tap = (x: number, y: number) => listener?.({ target: { closest: () => page }, clientX: x, clientY: y });
	return { root, tap, peeks };
}

test('a tap shows the original in place and tells the app; unpeek (sheet closed) puts the translation back', () => {
	const { root, tap, peeks } = fakePage();
	const sent: TapMessage[] = [];
	const unpeek = listenForTaps(root as unknown as HTMLElement, (_p, id) => ({ text: `source of ${id}`, type: 'paragraph' }), m => sent.push(m));
	tap(50, 20);
	assert.equal(sent[0]?.kind, 'translated');
	assert.equal(sent[0]?.source, 'source of p1');
	assert.equal(sent[0]?.page, 1);
	assert.deepEqual(peeks, [[['p1'], true]]);
	// A kept paragraph already shows its original: no peek, the reason goes to the sheet.
	tap(50, 120);
	assert.equal(sent[1]?.kind, 'unfit');
	assert.equal(sent[1]?.reason, '可用高度不足');
	assert.equal(sent[1]?.translation, '放不下的译文');
	assert.deepEqual(peeks, [[['p1'], true], [['p1'], false]]);
	unpeek();
	assert.equal(peeks.length, 2);
	tap(50, 20);
	unpeek();
	assert.deepEqual(peeks.slice(2), [[['p1'], true], [['p1'], false]]);
	// Between paragraphs: nothing.
	tap(50, 75);
	assert.equal(sent.length, 3);
});

test('a paragraph the overlay split off (<id>::pN) is found in its page block, as in the plugin', () => {
	const blocks = [{ id: 'page-0-region-3', sourceText: 'whole' }, { id: 'page-0-region-4', sourceText: 'other' }];
	assert.equal(ownerBlock(blocks, 'page-0-region-3::p0')?.sourceText, 'whole');
	assert.equal(ownerBlock(blocks, 'page-0-region-4')?.sourceText, 'other');
	assert.equal(ownerBlock(blocks, 'page-0-region-9::p1'), undefined);
});
