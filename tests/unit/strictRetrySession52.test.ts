import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReaderSession } from '../../src/reader/readerSession';
import { PageLedger } from '../../src/reader/pageLedger';
import { listProviders } from '../../src/translation/providers/registry';
import { pageContentKey } from '../../src/export/pageArchive';
import { rotatedTableNote } from '../../src/ui/statusCapsule';

/**
 * Behaviour tests for the session's strict-placement retry wiring (5.2, audit
 * AH-3): these replace source-text checks that only matched code shape — the
 * kind that let the split branch ship an unbound method with every test green.
 * The session is built with Object.create and minimal stubs; the strict page is
 * a fake element exposing the hooks the real one installs.
 */
const deferred = <T>() => {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>(r => {
		resolve = r;
	});
	return { promise, resolve };
};
/** 5.4: placement resolution runs in slices — let it finish before asserting. */
const settled = async () => {
	for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0));
};
const budgetProvider = listProviders().find(p => (p as { supportsCharBudget?: boolean }).supportsCharBudget)!.id;

function fakePage(o: { expand?: (ids: string[]) => string[]; shrink?: (ids: string[]) => string[]; apply?: () => { id: string; maxChars: number }[] } = {}) {
	const log: string[] = [];
	const el = {
		isConnected: true,
		pmExpandFit: (ids: string[]) => {
			log.push('expand:' + ids);
			return o.expand ? o.expand(ids) : ids;
		},
		pmShrinkFit: (ids: string[]) => {
			log.push('shrink:' + ids);
			return o.shrink ? o.shrink(ids) : ids;
		},
		pmRevert: (ids: string[]) => {
			log.push('revert:' + ids);
		},
		pmApplyCompressed: (m: Map<string, string>) => {
			log.push('apply:' + [...m.keys()]);
			return o.apply ? o.apply() : [];
		}
	};
	return { el: el as unknown as HTMLElement, log };
}

function session(compress: (entries: { id: string }[]) => Promise<Map<string, string>>) {
	const s = Object.create(ReaderSession.prototype) as Record<string, any>;
	const reports: unknown[] = [];
	const requests: string[][] = [];
	Object.assign(s, {
		destroyed: false,
		placementRuns: new WeakMap(), // 5.4: per-element queue of sliced placement runs
		ledger: new PageLedger(),
		renderToken: new Map<number, number>(),
		compressRounds: new Map<string, number>(),
		providerForPage: () => budgetProvider,
		manager: {
			compressBlocks: (_p: number, entries: { id: string }[]) => {
				requests.push(entries.map(e => e.id));
				return compress(entries);
			}
		},
		reportPlacement: (_p: number, el: unknown) => {
			reports.push(el);
		}
	});
	return { s, reports, requests };
}

test('a shrink-only render blocked by an in-flight compress still gets its final placement report', async () => {
	const pending = deferred<Map<string, string>>();
	const { s, reports, requests } = session(() => pending.promise);
	const older = fakePage();
	s.renderToken.set(0, 1);
	s.resolveStrictUnfit(0, older.el, [{ id: 'x', maxChars: 10 }], 1);
	await settled();
	assert.deepEqual(requests, [['x']], 'the older render compresses');
	const newer = fakePage({ shrink: () => [] }); // fits by shrinking: no compress needed
	s.renderToken.set(0, 2);
	s.resolveStrictUnfit(0, newer.el, [{ id: 'y', maxChars: 10 }], 2);
	await settled();
	assert.deepEqual(reports, [], 'nothing to report while the older compress is in flight');
	pending.resolve(new Map());
	await settled();
	assert.deepEqual(reports, [newer.el], "the compress's finally reports placement for the blocked render");
	assert.equal(requests.length, 1, 'no second compress');
});

test('shrink is tried before compress, and only what shrinking cannot fit is sent (5.2)', async () => {
	const { s, requests, reports } = session(async () => new Map([['b', 'short']]));
	const page = fakePage({ shrink: ids => ids.filter(id => id === 'b') });
	s.renderToken.set(3, 7);
	s.resolveStrictUnfit(3, page.el, [{ id: 'a', maxChars: 10 }, { id: 'b', maxChars: 10 }], 7);
	await settled();
	// 5.4: one block per call (sliced), same order: expand both, then shrink both.
	assert.deepEqual(page.log.slice(0, 4), ['expand:a', 'expand:b', 'shrink:a', 'shrink:b']);
	assert.deepEqual(requests, [['b']], 'a fitted by shrinking keeps its full translation');
	assert.ok(page.log.includes('apply:b'));
	assert.deepEqual(reports, [page.el], 'final placement report after the compressed text fits');
});

test('a block that has used its compress rounds keeps the original instead of another request', async () => {
	const { s, requests, reports } = session(async () => new Map());
	s.compressRounds.set('a', 2);
	const page = fakePage();
	s.renderToken.set(0, 1);
	s.resolveStrictUnfit(0, page.el, [{ id: 'a', maxChars: 10 }], 1);
	await settled();
	assert.deepEqual(requests, []);
	assert.ok(page.log.includes('revert:a'));
	assert.deepEqual(reports, [page.el]);
});

test('a stale render does nothing', async () => {
	const { s, requests, reports } = session(async () => new Map());
	const page = fakePage();
	s.renderToken.set(0, 2);
	s.resolveStrictUnfit(0, page.el, [{ id: 'a', maxChars: 10 }], 1);
	await settled();
	assert.deepEqual([page.log, requests, reports], [[], [], []]);
});

// ---- reportPlacement: the final step after a layout (archive, ring ✓, partial
// jump target, capsule progress with the rotated-table note). On the split
// branch it threw half way (unbound archivePage) while every test passed.

function placementSession(o: { current: number; rotated: boolean }) {
	const s = Object.create(ReaderSession.prototype) as Record<string, any>;
	const state = { pageIndex: 4, status: 'done', blocks: [{ id: 'b', sourceText: 'x', translationMode: 'translate' }], translations: new Map([['b', '译']]) };
	const pushed: Record<string, unknown>[] = [], archived: unknown[] = [];
	Object.assign(s, {
		destroyed: false,
		reader: { _internalReader: { _state: { primaryViewState: { pageIndex: o.current } } } },
		manager: { getPageState: () => state, exportPageDiagnostics: () => ({}) },
		placementKeys: new Map(),
		placementProbe: new Map(),
		placementStats: new Map(),
		geometryAudits: new Map(),
		abandonedBlocks: new Map(),
		translatedPages: new Set<number>(),
		lastPartial: null,
		extractor: { hasRotatedTable: () => o.rotated },
		pageArchive: {
			put: (...args: unknown[]) => {
				archived.push(args);
			}
		},
		pushOverlayProgress: (p: Record<string, unknown>) => {
			pushed.push(p);
		}
	});
	const el = {
		getAttribute: (k: string) => k === 'data-pm-content-key' ? pageContentKey(state.blocks as never, state.translations) : null,
		pmStats: () => ({
			replaceable: 3,
			committed: 2,
			abandoned: 1,
			pending: 0,
			tableIntentional: 0,
			tableFailed: 0,
			imageExcluded: 0,
			untranslated: 0,
			tooSmall: 0
		}),
		pmGeometryAudit: () => ({ violations: 0 }),
		pmAbandoned: () => [{ id: 'b', reason: 'no-room' }]
	} as unknown as HTMLElement;
	return { s, el, pushed, archived };
}

test('reportPlacement archives the page, marks it translated and reports partial progress with the rotated-table note', () => {
	const { s, el, pushed, archived } = placementSession({ current: 4, rotated: true });
	s.reportPlacement(4, el);
	assert.equal(archived.length, 1, 'archived (this was the step that threw on the split branch)');
	assert.ok(s.translatedPages.has(4), 'the resting ring shows ✓ for this page');
	assert.equal(s.lastPartial?.pageIndex, 4, '「查看保留原文」 can jump here');
	assert.equal(pushed.length, 1);
	assert.equal(pushed[0]!.phase, 'partial');
	assert.equal(pushed[0]!.kept, 1);
	assert.equal(pushed[0]!.note, rotatedTableNote());
});

test('reportPlacement keeps the books for a prefetched page but only annotates the current one', () => {
	const { s, el, pushed, archived } = placementSession({ current: 9, rotated: false });
	s.reportPlacement(4, el);
	assert.equal(archived.length, 1);
	assert.ok(s.translatedPages.has(4));
	assert.deepEqual(pushed, [], 'no capsule update for a page the reader is not on');
});

test('reportPlacement ignores a page whose content changed since it was laid out', () => {
	const { s, pushed, archived } = placementSession({ current: 4, rotated: false });
	const stale = { getAttribute: () => 'other-key' } as unknown as HTMLElement;
	s.reportPlacement(4, stale);
	assert.deepEqual([pushed, archived], [[], []]);
	assert.equal(s.translatedPages.size, 0);
});

// ---- 5.4: sliced placement passes -------------------------------------------

test('a compress round that brought nothing back does not re-measure that block (5.4)', async () => {
	// Round 1 sends a and b; the service shortens only b, which then fits.
	const { s, requests } = session(async () => new Map([['b', 'short']]));
	const page = fakePage();
	s.renderToken.set(0, 1);
	s.resolveStrictUnfit(0, page.el, [{ id: 'a', maxChars: 10 }, { id: 'b', maxChars: 10 }], 1);
	await settled();
	assert.deepEqual(requests[0], ['a', 'b']);
	const measuredA = page.log.filter(l => l === 'expand:a' || l === 'shrink:a').length;
	assert.equal(measuredA, 2, 'a: expanded and shrunk once, in round 1 only');
	assert.deepEqual(requests[1], ['a'], 'a still gets its second compress round');
});

test('two placement runs on one page element never interleave (5.4)', async () => {
	const { s } = session(async () => new Map());
	s.compressRounds.set('a', 2);
	s.compressRounds.set('b', 2);
	const page = fakePage();
	s.renderToken.set(0, 1);
	s.resolveStrictUnfit(0, page.el, [{ id: 'a', maxChars: 10 }], 1);
	s.resolveStrictUnfit(0, page.el, [{ id: 'b', maxChars: 10 }], 1);
	await settled();
	assert.deepEqual(page.log, ['expand:a', 'shrink:a', 'revert:a', 'expand:b', 'shrink:b', 'revert:b']);
});
