/**
 * TRACE 6.0, iOS M1c: the web core bundle (scripts/build-web.mjs) holds no
 * Zotero-only module and runs where there is no Zotero, Gecko or DOM global,
 * with the same page structure as the plugin. The bundle is built in memory.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { structureSpanPage, type SpanPage } from '../../src/reader/pagePipeline';
import bae4 from '../fixtures/regression/bae2010-p4.json';
import bae9 from '../fixtures/regression/bae2010-p9.json';

interface WebCore {
	WEB_CORE_API: number;
	platform(): unknown;
	setPlatform(p: unknown): void;
	structureSpanPage: typeof structureSpanPage;
	TextExtractor: new(reader: unknown, options: { includeReferences: boolean }) => { extractPage(i: number): Promise<{ sourceText: string }[]> };
}

let bundle: Promise<{ code: string; zotero: string[]; modules: string[] }> | null = null;
// Loaded when the tests run (not bundled into them), from the repository root the runner starts in.
const built = () =>
	bundle ??=
		(import(pathToFileURL(resolve('scripts/build-web.mjs')).href) as Promise<
			{ buildWebInMemory(): Promise<{ code: string; zotero: string[]; modules: string[] }> }
		>).then(m => m.buildWebInMemory());

/**
 * A fresh realm with the standard JavaScript globals and the timers every
 * browser (WKWebView included) has — no Zotero, Services, IOUtils, Components,
 * ChromeUtils, window or document.
 */
function load(code: string): WebCore {
	const ctx = createContext({ console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask });
	for (const g of ['Zotero', 'Services', 'IOUtils', 'PathUtils', 'Components', 'ChromeUtils', 'window', 'document']) {
		assert.equal(runInContext(`typeof ${g}`, ctx), 'undefined', g);
	}
	runInContext(code, ctx);
	return (ctx as { PaperMirrorCore: WebCore }).PaperMirrorCore;
}

const pageOf = (raw: { items: unknown; pageWidth: number; pageHeight: number }): SpanPage =>
	({ items: raw.items, pageWidth: raw.pageWidth, pageHeight: raw.pageHeight }) as SpanPage;

test('the web core bundle holds no Zotero-only module', async () => {
	const b = await built();
	assert.deepEqual(b.zotero, []);
	assert.ok(b.modules.some(m => m.endsWith('web/readerAdapter.stub.ts')), 'the Zotero reader adapter is stubbed');
	assert.ok(b.modules.some(m => m.endsWith('web/zoteroPlatform.stub.ts')), 'the Zotero platform is stubbed');
	assert.ok(!b.modules.some(m => /platform[\\/]zotero\.ts$|zoteroReaderAdapter\.ts$/.test(m)));
});

test('the web core runs with no Zotero globals and structures pages as the plugin does', async () => {
	const core = load((await built()).code);
	assert.equal(core.WEB_CORE_API, 1);
	assert.throws(() => core.platform(), /no platform\. Call setPlatform\(\)/, 'a clear error, not a Zotero ReferenceError');
	const ctx = { pageIndex: 3, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 0 };
	for (const [name, raw] of [['bae2010-p4', bae4], ['bae2010-p9', bae9]] as const) {
		const page = pageOf(raw);
		const mine = core.structureSpanPage(structuredClone(page), ctx);
		const plugin = structureSpanPage(structuredClone(page), ctx);
		assert.ok(plugin.blocks.length > 3, name);
		assert.deepEqual(JSON.parse(JSON.stringify(mine.blocks)), JSON.parse(JSON.stringify(plugin.blocks)), name);
	}
});

test('the web core extracts a page through the platform page source', async () => {
	const core = load((await built()).code);
	const lines = ['Lines served by the app page source.', 'The web core has no Zotero reader to fall back to.'];
	const page = {
		items: lines.map((text, i) => ({ text, rect: [70, 680 - 14 * i, 350, 690 - 14 * i] as [number, number, number, number], fontSize: 10 })),
		pageWidth: 612,
		pageHeight: 792
	};
	const asked: string[] = [];
	const ask = <T>(name: string, value: T) => (..._args: unknown[]): T => (asked.push(name), value);
	const reader = {
		getTextContentItems: async (..._a: unknown[]) => (asked.push('getTextContentItems'), page),
		getTextContentItemsLight: async () => page,
		getTextLayerItems: ask('getTextLayerItems', null),
		getPageCount: ask('getPageCount', 1),
		getCurrentPageIndex: ask('getCurrentPageIndex', 0),
		getFullTextInfo: async () => null,
		getImageBackgroundDiagnostics: ask('getImageBackgroundDiagnostics', undefined),
		getImageRectsPdf: async () => [],
		getPageBackground: async () => null,
		getPageData: async () => null,
		getPageEdgesPdf: async () => [],
		getPageView: ask('getPageView', null),
		getRenderedPageIndexes: ask('getRenderedPageIndexes', []),
		hasRenderedTextLayer: ask('hasRenderedTextLayer', false),
		injectPdfStyle: ask('injectPdfStyle', undefined),
		removePdfStyle: ask('removePdfStyle', undefined),
		lastEdgeScanStats: ask('lastEdgeScanStats', null),
		onPdfRenderEvents: ask('onPdfRenderEvents', () => {}),
		probeTextContentApi: async () => 'ok',
		repairTextLayerSymbols: ask('repairTextLayerSymbols', undefined),
		textLayerExists: ask('textLayerExists', false),
		waitForTextLayer: async () => false,
		PDF_GEOMETRY_EVENTS: []
	};
	const logged: string[] = [];
	core.setPlatform({
		id: 'test',
		prefs: { get: () => undefined, set: () => {}, clear: () => {} },
		log: { write: (line: string) => void logged.push(line) },
		secrets: null,
		ui: undefined,
		files: undefined,
		paths: undefined,
		reader
	});
	const blocks = await new core.TextExtractor({}, { includeReferences: true }).extractPage(0);
	assert.ok(asked.includes('getTextContentItems'), 'the app page source was asked');
	assert.equal(blocks.map(b => b.sourceText).join(' ').replace(/\s+/g, ' '), lines.join(' '));
});

test('the iOS reader page (M2a) bundles PDF.js and no Zotero-only module', async () => {
	const m =
		await (import(pathToFileURL(resolve('scripts/build-web.mjs')).href) as Promise<
			{ buildReaderInMemory(): Promise<{ code: string; zotero: string[]; modules: string[] }> }
		>);
	const r = await m.buildReaderInMemory();
	assert.deepEqual(r.zotero, []);
	assert.ok(r.modules.some(x => /pdfjs-dist[\\/]legacy[\\/]build[\\/]pdf\.mjs$/.test(x)), 'the legacy PDF.js build (Safari 16)');
	assert.ok(r.code.includes('cMapUrl: "cmaps/"') || r.code.includes('cMapUrl:"cmaps/"'), 'CJK CMaps from the app bundle');
	assert.ok(r.code.includes('standard_fonts/'), 'standard fonts from the app bundle');
	assert.ok(!/isEvalSupported:\s*!0|isEvalSupported:\s*true/.test(r.code), 'no eval in the reader');
});
