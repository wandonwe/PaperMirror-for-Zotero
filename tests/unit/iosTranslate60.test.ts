/**
 * TRACE 6.0 (iOS M3b): the app's translation path end to end in Node — a
 * synthetic paper through the shared structure pipeline, the plugin's
 * TranslationManager and request path (src/web/translateSession.ts), the
 * "ollama" provider against scripts/ios/mock-server.mjs. The platform's HTTP
 * is fetch here; in the app it is URLSession behind the same interface.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { FileStore } from '../../src/platform';
import { setPlatform, type Platform } from '../../src/platform';
import { runProbe } from '../../src/web/probe';
import { readPage } from '../../src/web/readAhead';
import { createTranslation } from '../../src/web/translateSession';
import { readDocumentEdges, readDocumentImages, readDocumentSpans, structureDocumentSpans, type PdfjsDocument } from '../../src/reader/pdfDocumentStructure';
import type { PageStructure } from '../../src/reader/pagePipeline';
import type { PageTranslationState } from '../../src/translation/translationManager';

const PDFJS = 'pdfjs-dist/legacy/build/pdf.mjs';
type Pdfjs = { getDocument(o: unknown): { promise: Promise<unknown> }; OPS: Record<string, number> };

async function structuredSample(): Promise<PageStructure[]> {
	const file = join(mkdtempSync(join(tmpdir(), 'pm-tr-')), 'sample.pdf');
	execFileSync(process.execPath, [resolve('scripts/ios/sample-pdf.mjs'), file]);
	const { getDocument, OPS } = (await import(PDFJS)) as Pdfjs;
	const dist = resolve('node_modules/pdfjs-dist');
	const pdf =
		(await getDocument({
			data: new Uint8Array(readFileSync(file)),
			isEvalSupported: false,
			cMapUrl: join(dist, 'cmaps') + '/',
			cMapPacked: true,
			standardFontDataUrl: join(dist, 'standard_fonts') + '/',
			verbosity: 0
		}).promise) as PdfjsDocument;
	const spans = await readDocumentSpans('sample', pdf);
	spans.edges = await readDocumentEdges(pdf, OPS);
	spans.images = await readDocumentImages(pdf, OPS);
	const pages: PageStructure[] = [];
	structureDocumentSpans(spans, (_r, i, result) => (pages[i] = result));
	return pages;
}

/** Real files under a temp folder, as the app's container would hold them. */
function diskFiles(): FileStore {
	const exists = (p: string) => fsp.access(p).then(() => true, () => false);
	return {
		exists,
		read: async p => new Uint8Array(await fsp.readFile(p)),
		readJSON: async p => JSON.parse(await fsp.readFile(p, 'utf8')),
		readUTF8: p => fsp.readFile(p, 'utf8'),
		write: async (p, data) => (await fsp.mkdir(dirname(p), { recursive: true }), await fsp.writeFile(p, data), data.length),
		writeJSON: async (p, v) => (await fsp.mkdir(dirname(p), { recursive: true }), await fsp.writeFile(p, JSON.stringify(v)), 0),
		writeUTF8: async (p, t) => (await fsp.mkdir(dirname(p), { recursive: true }), await fsp.writeFile(p, t), t.length),
		remove: (p, o) => fsp.rm(p, { recursive: !!o?.recursive, force: true }),
		makeDirectory: p => fsp.mkdir(p, { recursive: true }).then(() => {}),
		getChildren: async p => (await fsp.readdir(p).catch(() => [])).map(n => join(p, n)),
		stat: async p => {
			const st = await fsp.stat(p).catch(() => null);
			return st ? { size: st.size, lastModified: st.mtimeMs, type: st.isDirectory() ? 'directory' : 'regular' } : undefined;
		},
		setPermissions: async () => {}
	} as FileStore;
}

function testPlatform(port: number, dataDir?: string, extra: Record<string, unknown> = {}, sent?: string[]): Platform {
	const prefs = new Map<string, unknown>([
		['bilingualReader.provider', 'ollama'],
		['bilingualReader.providerProfiles', JSON.stringify({ ollama: { apiBaseUrl: `http://127.0.0.1:${port}`, model: 'mock' } })],
		['bilingualReader.sourceLanguage', 'en'],
		['bilingualReader.targetLanguage', 'zh-CN'],
		...Object.entries(extra).map(([k, v]) => [`bilingualReader.${k}`, v] as [string, unknown])
	]);
	return {
		id: 'test',
		prefs: {
			get: k => prefs.get(k),
			set: (k, v) => void prefs.set(k, v),
			clear: k => void prefs.delete(k),
			observe: () => Symbol('o'),
			unobserve: () => {}
		},
		log: { error: () => {}, debug: () => {} },
		secrets: { search: async () => [], add: async () => {}, modify: () => {}, remove: () => {} },
		http: {
			async request(method, url, init) {
				if (typeof init.body === 'string') sent?.push(init.body);
				const r = await fetch(url, { method, headers: init.headers, body: init.body ?? undefined, signal: init.signal });
				return { status: r.status, text: await r.text(), finalURL: r.url };
			}
		},
		ui: undefined as never,
		files: dataDir ? diskFiles() : undefined as never,
		paths: (dataDir
			? {
				join: (...p: string[]) => join(...p),
				parent: (p: string) => dirname(p),
				filename: (p: string) => p.slice(p.lastIndexOf('/') + 1),
				tempDir: dataDir,
				dataDir: () => dataDir
			}
			: undefined) as never
	};
}

test('a page is translated in the app path: structure, manager, provider, mock model', async () => {
	const port = 8790 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	setPlatform(testPlatform(port, mkdtempSync(join(tmpdir(), 'pm-tr-data-'))));
	try {
		const pages = await structuredSample();
		const states: PageTranslationState[] = [];
		const done = new Promise<PageTranslationState>((resolveDone, reject) => {
			const manager = createTranslation({
				docKey: 'sample',
				pageCount: pages.length,
				title: 'sample',
				blocksFor: async i => pages[i]!.blocks,
				onPage: state => {
					states.push(state);
					if (state.status === 'done') resolveDone(state);
					if (state.status === 'error') reject(new Error(`page error: ${state.error?.code} ${state.error?.message}`));
				}
			});
			void manager.ensurePage(0, 0, { foreground: true });
		});
		const state = await Promise.race([done, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 60000))]);
		const prose = pages[0]!.blocks.filter(b => b.type === 'paragraph' || b.type === 'heading');
		assert.ok(state.translations.size >= prose.length, `${state.translations.size} of ${prose.length} prose blocks translated`);
		const heading = pages[0]!.blocks.find(b => b.type === 'heading' && /^1\. Introduction/.test(b.sourceText))!;
		assert.match(state.translations.get(heading.id)!, /^1\. \u8bcd/, 'the stand-in translation, numbering kept');
		const stats = JSON.parse(execFileSync('curl', ['-s', `http://127.0.0.1:${port}/stats`]).toString()) as { chat: number; blocks: number };
		assert.ok(stats.chat >= 1, 'the mock model was asked');
	}
	finally {
		await new Promise(r => setTimeout(r, 900)); // the store's last writes (500 ms window)
		setPlatform(null);
		server.kill();
	}
});

test('the page after the one being read is translated ahead, wherever that is', async () => {
	const port = 9190 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	setPlatform(testPlatform(port, mkdtempSync(join(tmpdir(), 'pm-tr-data-'))));
	try {
		const pages = await structuredSample(), done = new Set<number>();
		const manager = createTranslation({
			docKey: 'ahead',
			prefetch: true,
			pageCount: 5,
			title: 'sample',
			// The sample's own pages, then its first ones once more.
			blocksFor: async i => pages[i % pages.length]!.blocks.map(b => ({ ...b, pageIndex: i })),
			onPage: state => void (state.status === 'done' && done.add(state.pageIndex + 1))
		});
		readPage(manager, 3, { ahead: true, whole: false });
		for (let i = 0; i < 100 && !(done.has(3) && done.has(4)); i++) await new Promise(r => setTimeout(r, 100));
		await new Promise(r => setTimeout(r, 1200));
		assert.ok(done.has(3) && done.has(4), `translated: ${[...done]}`);
		assert.ok(!done.has(1) && !done.has(5), 'and no further');
	}
	finally {
		await new Promise(r => setTimeout(r, 900));
		setPlatform(null);
		server.kill();
	}
});

test('page by page, and beside the whole paper, a page is only asked for', () => {
	const calls: string[] = [],
		manager = { setCurrentPage: (i: number) => void calls.push(`at ${i}`), ensurePage: async (i: number) => void calls.push(`ask ${i}`) };
	readPage(manager, 4, { ahead: true, whole: false });
	readPage(manager, 4, { ahead: true, whole: true });
	readPage(manager, 4, { ahead: false, whole: false });
	assert.deepEqual(calls, ['at 3', 'ask 3', 'ask 3']);
});

test('a page translated once comes from the cache the next time, without asking the model (M3c)', async () => {
	const port = 8890 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	const dataDir = mkdtempSync(join(tmpdir(), 'pm-cache-'));
	setPlatform(testPlatform(port, dataDir));
	const chats = async () => ((await (await fetch(`http://127.0.0.1:${port}/stats`)).json()) as { chat: number }).chat;
	const translateOnce = (pages: PageStructure[]) =>
		new Promise<PageTranslationState>((resolveDone, reject) => {
			const manager = createTranslation({
				docKey: 'sample-fingerprint',
				pageCount: pages.length,
				title: 'sample',
				blocksFor: async i => pages[i]!.blocks,
				onPage: state => {
					if (state.status === 'done') {
						resolveDone(state);
					}
					if (state.status === 'error') {
						reject(new Error(`page error: ${state.error?.code}`));
					}
				}
			});
			void manager.ensurePage(0, 0, { foreground: true });
		});
	try {
		const pages = await structuredSample();
		const first = await translateOnce(pages);
		// The page shows before its cache write starts; the next session comes after it.
		const pageFiles = async () =>
			(await fsp.readdir(dataDir, { recursive: true })).filter(f =>
				/page-.*\.json$|\/p\d+.*\.json$|\.json$/.test(String(f)) && !/segments/.test(String(f))
			);
		for (let i = 0; i < 100 && !(await pageFiles()).length; i++) await new Promise(r => setTimeout(r, 50));
		const asked = await chats();
		assert.ok(asked >= 1 && !first.fromCache);
		// A new session (the app opened again): same paper, same settings.
		const second = await translateOnce(pages);
		assert.equal(await chats(), asked, 'no request to the model the second time');
		assert.ok(second.fromCache, 'served from the page cache');
		// The page rows as the plugin caches them: every block of the page has its translation.
		assert.deepEqual([...second.translations.keys()].sort(), [...first.translations.keys()].sort());
		assert.ok([...second.translations.values()].every(t => t.includes('\u8bcd')));
		const files = await fsp.readdir(dataDir, { recursive: true });
		assert.ok(files.some(f => /\.json$/.test(String(f))), 'written as files in the data folder');
	}
	finally {
		await new Promise(r => setTimeout(r, 900)); // the store's last writes (500 ms window)
		setPlatform(null);
		server.kill();
	}
});

test('the glossary and the no-translate list reach the model, as the cache identity says (M5a)', async () => {
	const port = 8990 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	const sent: string[] = [];
	setPlatform(
		testPlatform(port, mkdtempSync(join(tmpdir(), 'pm-tr-data-')), {
			glossaryGlobal: JSON.stringify([{ source: 'reading aid', target: '\u9605\u8bfb\u8f85\u52a9' }]),
			noTranslateList: '# comment\nPaperMirror\nzoom levels'
		}, sent)
	);
	try {
		const pages = await structuredSample();
		await new Promise<PageTranslationState>((resolveDone, reject) => {
			const manager = createTranslation({
				docKey: 'glossary',
				pageCount: pages.length,
				title: 'sample',
				blocksFor: async i => pages[i]!.blocks,
				onPage: state => {
					if (state.status === 'done') resolveDone(state);
					if (state.status === 'error') reject(new Error(`page error: ${state.error?.code}`));
				}
			});
			void manager.ensurePage(0, 0, { foreground: true });
		});
		const all = sent.join('\n');
		assert.match(all, /\\u9605\\u8bfb\\u8f85\\u52a9|\u9605\u8bfb\u8f85\u52a9/, 'the glossary target is in the prompt');
		assert.match(all, /zoom levels/, 'the no-translate term is named in the prompt');
	}
	finally {
		await new Promise(r => setTimeout(r, 900)); // the store's last writes (500 ms window)
		setPlatform(null);
		server.kill();
	}
});

test('M5b: Test connection runs the plugin test with the fields as typed: the mock answers; a closed port does not', async () => {
	const port = 9100 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	setPlatform(testPlatform(port));
	try {
		const good = await runProbe({ providerId: 'ollama', apiBaseURL: `http://127.0.0.1:${port}`, model: 'mock' });
		assert.equal(good.ok, true, JSON.stringify(good));
		const bad = await runProbe({ providerId: 'ollama', apiBaseURL: 'http://127.0.0.1:1', model: 'mock' });
		assert.equal(bad.ok, false);
	}
	finally {
		await new Promise(r => setTimeout(r, 900)); // the store's last writes (500 ms window)
		setPlatform(null);
		server.kill();
	}
});

// iOS audit 2026-12-24: a paper opened again showed nothing of its translation until asked, page by page.
test('a page translated before is read back without a request: whole, or in part; not under another language', async () => {
	const port = 9300 + Math.floor(Math.random() * 100);
	const server = spawn(process.execPath, [resolve('scripts/ios/mock-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
	await new Promise<void>(r => server.stdout!.once('data', () => r()));
	const data = mkdtempSync(join(tmpdir(), 'pm-tr-data-'));
	const session = async (extra: Record<string, unknown>, sent: string[], drop?: string) => {
		const platform = testPlatform(port, data, extra, sent);
		if (drop) {
			// One paragraph never comes back: the page is not complete and stays out of the page cache.
			const real = platform.http!.request.bind(platform.http);
			platform.http!.request = async (method, url, init) => {
				const r = await real(method, url, init);
				const body = JSON.parse(r.text) as { choices: { message: { content: string } }[] };
				const content = body.choices[0]!.message.content;
				if (content.startsWith('{')) {
					const answer = JSON.parse(content) as { translations: { id: string }[] };
					answer.translations = answer.translations.filter(t => t.id !== drop);
					body.choices[0]!.message.content = JSON.stringify(answer);
				}
				else body.choices[0]!.message.content = '';
				return { ...r, text: JSON.stringify(body) };
			};
		}
		setPlatform(platform);
		const manager = createTranslation({
			docKey: 'kept',
			pageCount: pages.length,
			title: 'sample',
			blocksFor: async i => pages[i]!.blocks,
			onPage: () => {}
		});
		return manager;
	};
	const pages = await structuredSample();
	try {
		const sent: string[] = [];
		const first = await session({}, sent);
		await first.ensurePage(0, 0, { foreground: true });
		const active = pages[2]!.blocks.filter(b => b.translationMode !== 'preserve');
		const partly = await session({}, sent, active[1]!.id);
		await partly.ensurePage(2, 0, { foreground: true });
		await new Promise(r => setTimeout(r, 1500)); // the store's write window
		assert.ok(sent.length > 0);

		const later: string[] = [];
		const again = await session({}, later);
		const whole = await again.showSaved(0);
		assert.equal(whole?.status, 'done');
		assert.equal(whole!.translations.size, pages[0]!.blocks.filter(b => b.translationMode !== 'preserve').length);
		const part = await again.showSaved(2);
		assert.equal(part?.status, 'idle', 'a later "translate this page" goes on from here');
		assert.ok(!part!.translations.has(active[1]!.id) && part!.translations.size >= active.length - 2);
		assert.equal(await again.showSaved(1), undefined, 'never translated');
		assert.equal(later.length, 0, 'nothing asked of the service');
		// Going on asks for what is missing only.
		await again.ensurePage(2, 0, { foreground: true });
		assert.equal(later.length, 1);
		const asked = (JSON.parse(later[0]!) as { messages: { content: string }[] }).messages.at(-1)!.content;
		assert.ok((JSON.parse(asked) as { blocks: unknown[] }).blocks.length <= 2, asked.slice(0, 200));

		const other: string[] = [];
		const traditional = await session({ targetLanguage: 'zh-TW' }, other);
		assert.equal(await traditional.showSaved(0), undefined);
		assert.equal(other.length, 0);
	}
	finally {
		await new Promise(r => setTimeout(r, 900)); // the store's last writes (500 ms window)
		setPlatform(null);
		server.kill();
	}
});
