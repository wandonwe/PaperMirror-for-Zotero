/**
 * TRACE 6.0 (iOS M1a) · preferences, logging, credentials and HTTP reach the
 * platform through one object, so the iOS app can supply its own (Keychain,
 * URLSession) while the Zotero plugin keeps its exact behaviour (the default).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPlatform, type Platform, type SecretEntry } from '../../src/platform';
import { getPref, setPref } from '../../src/utils/prefs';
import * as logger from '../../src/utils/logger';
import { clearKeyCache, getApiKey, setApiKey } from '../../src/security/credentialStore';
import { requestJSON } from '../../src/translation/providers/httpClient';
import { ReaderSession } from '../../src/reader/readerSession';
import { confirmDestructive } from '../../src/utils/confirmDestructive';
import { getString } from '../../src/utils/l10n';
import { zoteroPlatform } from '../../src/platform/zotero';

function testPlatform() {
	const prefs = new Map<string, unknown>();
	const lines: string[] = [];
	const saved: SecretEntry[] = [];
	const calls: { method: string; url: string; body: string | null }[] = [];
	const copied: string[] = [];
	const asked: string[] = [];
	const answer: { value: boolean | undefined; choice: number | undefined } = { value: true, choice: undefined };
	const pickers: { fileName: string; title: string; win: unknown; logs: boolean }[] = [];
	const p: Platform = {
		id: 'test',
		prefs: { get: k => prefs.get(k), set: (k, v) => void prefs.set(k, v), clear: k => void prefs.delete(k), observe: () => 'x', unobserve: () => {} },
		log: { error: l => void lines.push('E ' + l), debug: l => void lines.push('D ' + l) },
		secrets: {
			search: async () => saved,
			add: async (username, password) => void saved.push({ username, password }),
			modify: (e, username, password) => void (Object.assign(e, { username, password })),
			remove: e => void saved.splice(saved.indexOf(e), 1)
		},
		ui: {
			copyText: text => void copied.push(text),
			savePicker: (fileName, title, win, debug) => {
				pickers.push({ fileName, title, win, logs: typeof debug === 'function' });
				return { show: async () => 'ok', path: () => '/test/' + fileName };
			},
			mainWindow: () => null,
			confirm: (title, text) => {
				asked.push(title);
				return answer.value;
			},
			choose: title => {
				asked.push(title);
				return answer.choice;
			},
			openSettings: () => void asked.push('settings')
		},
		files: undefined as never,
		paths: undefined as never,
		http: {
			request: async (method, url, init) => {
				calls.push({ method, url, body: init.body });
				return url.includes('down') ? { status: 0, text: '' } : { status: 200, text: '{"ok":true}', finalURL: url };
			}
		}
	};
	return { p, prefs, lines, saved, calls, copied, pickers, asked, answer };
}

test('preferences and logs go to the platform', () => {
	const t = testPlatform();
	setPlatform(t.p);
	try {
		setPref('targetLanguage', 'zh-CN');
		assert.equal(t.prefs.get('bilingualReader.targetLanguage'), 'zh-CN', 'the full key, namespaced as in Zotero');
		assert.equal(getPref('targetLanguage'), 'zh-CN');
		assert.equal(getPref('model', 'fallback'), 'fallback');
		logger.error('seam', 'boom');
		assert.ok(t.lines.some(l => l.startsWith('E ') && l.includes('[seam] boom')));
	}
	finally {
		setPlatform(null);
	}
});

test('API keys go to the platform credential store, not the pref fallback', async () => {
	const t = testPlatform();
	setPlatform(t.p);
	try {
		clearKeyCache();
		assert.equal(await setApiKey('openai', 'sk-test-123'), 'secure');
		assert.deepEqual(t.saved, [{ username: 'openai', password: 'sk-test-123' }]);
		assert.equal(t.prefs.get('bilingualReader.apiKeyFallback'), undefined, 'no plaintext copy');
		clearKeyCache();
		assert.equal(await getApiKey('openai'), 'sk-test-123');
		assert.equal(await setApiKey('openai', 'sk-test-456'), 'secure');
		assert.deepEqual(t.saved, [{ username: 'openai', password: 'sk-test-456' }], 'modified in place');
		assert.equal(await setApiKey('openai', ''), 'removed');
		assert.deepEqual(t.saved, []);
	}
	finally {
		clearKeyCache();
		setPlatform(null);
	}
});

test('a platform without a credential store falls back as an unavailable Login Manager did', async () => {
	const t = testPlatform();
	setPlatform({ ...t.p, secrets: null });
	try {
		clearKeyCache();
		assert.equal(await setApiKey('deepseek', 'sk-x'), 'plaintext');
		clearKeyCache();
		assert.equal(await getApiKey('deepseek'), 'sk-x');
	}
	finally {
		clearKeyCache();
		setPlatform(null);
	}
});

test('HTTP goes through the platform transport when it has one', async () => {
	const t = testPlatform();
	setPlatform(t.p);
	try {
		const r = await requestJSON('https://api.example.com/v1/chat', { headers: { a: 'b' }, body: { q: 1 }, timeoutMs: 1000 });
		assert.deepEqual(r.json, { ok: true });
		assert.deepEqual(t.calls, [{ method: 'POST', url: 'https://api.example.com/v1/chat', body: '{"q":1}' }]);
		await assert.rejects(
			requestJSON('https://down.example.com/', { headers: {}, timeoutMs: 1000 }),
			(e: { code?: string; retryable?: boolean }) => e.code === 'NETWORK' && e.retryable === true,
			'status 0 is a retryable network error, as on the Zotero path'
		);
	}
	finally {
		setPlatform(null);
	}
});

test('text extraction reads pages through the platform page source when it has one (iOS M1b)', async () => {
	const zotero = await import('../../src/reader/zoteroReaderAdapter');
	const { TextExtractor } = await import('../../src/reader/textExtractor');
	const t = testPlatform();
	const mine = ['Lines served by the platform page source.', 'Not by the Zotero reader underneath.'];
	const page = {
		items: mine.map((text, i) => ({ text, rect: [70, 680 - 14 * i, 350, 690 - 14 * i] as [number, number, number, number], fontSize: 10 })),
		pageWidth: 612,
		pageHeight: 792
	};
	let served = 0;
	// The PDF underneath holds other text: reading it directly would show up.
	const pdfDocument = {
		numPages: 1,
		getPage: async () => ({
			view: [0, 0, 612, 792],
			getTextContent: async () => ({ items: [{ str: 'Zotero reader text', width: 100, transform: [10, 0, 0, 10, 70, 680] }] }),
			getOperatorList: async () => ({ fnArray: [], argsArray: [] })
		})
	};
	const reader = { _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument } } } } };
	setPlatform({
		...t.p,
		http: undefined,
		prefs: { ...t.p.prefs, get: () => undefined },
		reader: { ...zotero, getTextContentItems: async () => (served++, page), getTextContentItemsLight: async () => page, getTextLayerItems: () => null }
	});
	try {
		const blocks = await new TextExtractor(reader, { includeReferences: true }).extractPage(0);
		assert.ok(served > 0, 'the platform page source was asked');
		assert.equal(blocks.map(b => b.sourceText).join(' ').replace(/\s+/g, ' '), mine.join(' '));
	}
	finally {
		setPlatform(null);
	}
});

test('the session copies and opens save dialogs through the platform', async () => {
	const t = testPlatform();
	setPlatform(t.p);
	try {
		const notices: string[] = [];
		const session = Object.assign(Object.create(ReaderSession.prototype), { flashNotice: (m: string) => void notices.push(m) }) as {
			copyTermsTsv(terms: { source: string; target: string }[]): void;
			createSavePicker(fileName: string, title: string, win: unknown): { show(): Promise<string>; path(): string | null } | null;
		};
		session.copyTermsTsv([{ source: 'attention', target: '注意力' }]);
		assert.deepEqual(t.copied, ['attention\t注意力']);
		assert.equal(notices.length, 1, 'the copy is confirmed to the reader');

		const win = { kind: 'window' };
		const picker = session.createSavePicker('corpus.jsonl', 'Save', win);
		assert.deepEqual(t.pickers, [{ fileName: 'corpus.jsonl', title: 'Save', win, logs: true }], 'the picker gets the session logger');
		assert.equal(picker?.path(), '/test/corpus.jsonl');
	}
	finally {
		setPlatform(null);
	}
});

test('dialogs, settings and the library go through the platform (iOS M1c)', async () => {
	const t = testPlatform();
	setPlatform(t.p);
	try {
		// A destructive action asks through the platform; no dialog means no.
		assert.equal(confirmDestructive(null, 'Delete?', 'gone'), true);
		t.answer.value = false;
		assert.equal(confirmDestructive(null, 'Delete?', 'gone'), false);
		t.answer.value = undefined;
		assert.equal(confirmDestructive(null, 'Delete?', 'gone'), false, 'a question that cannot be asked is a no');
		assert.deepEqual(t.asked, ['Delete?', 'Delete?', 'Delete?']);

		const notices: string[] = [];
		const session = Object.assign(Object.create(ReaderSession.prototype), { flashNotice: (m: string) => void notices.push(m) }) as {
			confirmCorpusPrivacy(): boolean;
			openSettings(): void;
			revealFn(): ((path: string) => void) | undefined;
		};
		// The corpus holds full page text: without a dialog it is not written.
		assert.equal(session.confirmCorpusPrivacy(), false);
		assert.deepEqual(notices, [getString('papermirror-notice-corpus-no-dialog')]);
		t.answer.value = true;
		assert.equal(session.confirmCorpusPrivacy(), true);

		session.openSettings();
		assert.equal(t.asked.at(-1), 'settings');
		assert.equal(session.revealFn(), undefined, 'no file manager → the caller tells the path');
		const shown: string[] = [];
		t.p.ui.reveal = path => void shown.push(path);
		session.revealFn()?.('/out/a.pdf');
		assert.deepEqual(shown, ['/out/a.pdf']);
	}
	finally {
		setPlatform(null);
	}
});

test('the Zotero dialogs keep the old prompt behaviour (iOS M1c)', () => {
	const g = globalThis as Record<string, unknown>;
	const before = { Services: g.Services, Zotero: g.Zotero };
	const ui = zoteroPlatform().ui;
	try {
		delete g.Services;
		g.Zotero = { getMainWindow: () => 'main' };
		assert.equal(ui.confirm('t', 'x'), undefined, 'no prompt service → no dialog');
		assert.equal(ui.choose('t', 'x', ['a', 'b', 'c']), undefined);

		const seen: unknown[][] = [];
		g.Services = {
			prompt: { confirm: (...a: unknown[]) => (seen.push(['confirm', ...a]), true), confirmEx: (...a: unknown[]) => (seen.push(['confirmEx', ...a]), 1) }
		};
		assert.equal(ui.confirm('t', 'x'), true);
		assert.equal(ui.confirm('t', 'x', null), true);
		assert.equal(ui.choose('t', 'x', ['Save', 'Copy', 'Cancel']), 1);
		assert.deepEqual(seen[0], ['confirm', 'main', 't', 'x'], 'parented to the main window by default');
		assert.deepEqual(seen[1], ['confirm', null, 't', 'x'], 'an explicit null parent stays null');
		assert.deepEqual(seen[2]!.slice(0, 8), ['confirmEx', 'main', 't', 'x', 127 | (127 << 8) | (127 << 16), 'Save', 'Copy', 'Cancel']);

		g.Services = { prompt: { confirm: () => false } };
		assert.equal(ui.choose('t', 'x', ['Save', 'Copy', 'Cancel']), 2, 'without confirmEx: no → the last button');
		g.Services = {
			prompt: {
				confirm: () => {
					throw new Error('x');
				}
			}
		};
		assert.equal(ui.confirm('t', 'x'), false, 'a dialog that fails is a no');
		assert.equal(ui.choose('t', 'x', ['Save', 'Copy', 'Cancel']), 2, 'a dialog that fails picks the last (cancel) button');
	}
	finally {
		for (const [k, v] of Object.entries(before)) if (v === undefined) delete g[k]; else g[k] = v;
	}
});
