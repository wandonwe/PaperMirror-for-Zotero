/**
 * DuoLeaf 0.2: the paper the app comes with reads in both languages without a service: every paragraph the
 * pipeline finds in it has its translation, the plugin's checks take it, and nothing is sent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setPlatform, type Platform } from '../../src/platform';
import { DEMO_TITLE, DemoPaper, type DemoTexts } from '../../src/web/demo';
import { createTranslation } from '../../src/web/translateSession';
import { readDocumentEdges, readDocumentImages, readDocumentSpans, structureDocumentSpans, type PdfjsDocument } from '../../src/reader/pdfDocumentStructure';
import { builtinRefiners, DEFAULT_REFINERS } from '../../src/reader/refine/builtin';
import type { PageStructure } from '../../src/reader/pagePipeline';

const PDFJS = 'pdfjs-dist/legacy/build/pdf.mjs';
type Pdfjs = { getDocument(o: unknown): { promise: Promise<unknown> }; OPS: Record<string, number> };

async function sample(): Promise<{ pages: PageStructure[]; title: string; texts: DemoTexts }> {
	const dir = mkdtempSync(join(tmpdir(), 'pm-demo-')), script = resolve('scripts/ios/demo-paper.mjs');
	execFileSync(process.execPath, [
		'--input-type=module',
		'-e',
		`import { writeFileSync } from 'node:fs'; import { demoPdf, demoTexts } from ${JSON.stringify(script)};
		writeFileSync(${JSON.stringify(join(dir, 'a.pdf'))}, await demoPdf()); writeFileSync(${
			JSON.stringify(join(dir, 'a.json'))
		}, JSON.stringify(demoTexts()));`
	]);
	const { getDocument, OPS } = (await import(PDFJS)) as Pdfjs;
	const pdf =
		(await getDocument({
			data: new Uint8Array(readFileSync(join(dir, 'a.pdf'))),
			isEvalSupported: false,
			standardFontDataUrl: join(resolve('node_modules/pdfjs-dist'), 'standard_fonts') + '/',
			verbosity: 0
		}).promise) as PdfjsDocument & { getMetadata(): Promise<{ info: { Title: string } }> };
	const spans = await readDocumentSpans('demo', pdf);
	spans.edges = await readDocumentEdges(pdf, OPS);
	spans.images = await readDocumentImages(pdf, OPS);
	const pages: PageStructure[] = [];
	const { refiners, mode } = builtinRefiners([...DEFAULT_REFINERS]);
	structureDocumentSpans(spans, (_r, i, result) => (pages[i] = result), { refine: mode, refiners });
	return { pages, title: (await pdf.getMetadata()).info.Title, texts: JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8')) as DemoTexts };
}

const words = (page: PageStructure) => page.blocks.filter(b => b.translationMode !== 'preserve');

for (const target of ['zh-CN', 'zh-TW']) {
	test(`the sample paper is translated without a service (${target})`, async () => {
		const { pages, title, texts } = await sample();
		assert.equal(title, DEMO_TITLE);
		const demo = new DemoPaper(texts), sent: string[] = [];
		const prefs = new Map<string, unknown>([['bilingualReader.provider', 'openai'], ['bilingualReader.targetLanguage', target]]);
		setPlatform(
			{
				id: 'test',
				prefs: { get: (k: string) => prefs.get(k), set() {}, clear() {}, observe: () => 1, unobserve() {} },
				log: { error() {}, debug() {} },
				secrets: { search: async () => [], add: async () => {}, modify() {}, remove() {} },
				http: {
					request: async (_m: string, url: string) => {
						sent.push(url);
						throw new Error('offline');
					}
				},
				files: { exists: async () => false, makeDirectory: async () => {}, getChildren: async () => [], stat: async () => undefined },
				paths: { join, parent: (p: string) => p, filename: (p: string) => p, tempDir: '/tmp', dataDir: () => '/tmp/none' }
			} as unknown as Platform
		);
		try {
			const manager = createTranslation({
				docKey: 'demo',
				pageCount: pages.length,
				title,
				blocksFor: async i => pages[i]!.blocks,
				builtIn: (blocks, to) => demo.page(blocks, to),
				onPage() {}
			});
			for (const [i, page] of pages.entries()) {
				const state = await manager.showSaved(i);
				assert.equal(state?.status, 'done', `page ${i + 1}`);
				for (const b of words(page)) {
					const shown = state!.translations.get(b.id);
					assert.match(shown ?? '', /[\u4e00-\u9fff]/, b.sourceText);
					// Every figure of the original is in the translation: the sample is there to be checked.
					for (const n of b.sourceText.match(/\d+(?:\.\d+)?/g) ?? []) assert.ok(shown!.includes(n), `${n} in ${shown}`);
					if (b.type === 'paragraph' && !b.tableId) assert.ok(demo.explain(b.sourceText, target)?.length, b.sourceText);
				}
			}
			assert.deepEqual(sent, []);
		}
		finally {
			setPlatform(null);
		}
	});
}

test('another paper, or another language, is not answered from the sample', async () => {
	const { pages, texts } = await sample();
	const demo = new DemoPaper(texts), blocks = words(pages[2]!);
	assert.equal(demo.page(blocks, 'ja'), null);
	assert.equal(demo.page([...blocks, { ...blocks[0]!, sourceText: 'Not in the sample.' }], 'zh-CN'), null);
	assert.equal(await DemoPaper.of('Heart Rate and Image Quality'), null);
	assert.equal(demo.explain('Not in the sample.', 'zh-CN'), null);
});
