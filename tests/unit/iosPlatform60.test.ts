/**
 * TRACE 6.0 (iOS M3a): the iOS Platform on the page's side (src/web/
 * iosPlatform.ts), against a fake app bridge: what it sends, and how the
 * core's prefs, credential store and HTTP client work through it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { iosPlatform } from '../../src/web/iosPlatform';
import { setPlatform } from '../../src/platform';
import { getPref, setPref } from '../../src/utils/prefs';
import { clearKeyCache, getApiKey, setApiKey } from '../../src/security/credentialStore';
import { requestJSON } from '../../src/translation/providers/httpClient';

type Sent = Record<string, unknown> & { op: string };

function withBridge(reply: (m: Sent) => unknown) {
	const sent: Sent[] = [];
	(globalThis as Record<string, unknown>).webkit = {
		messageHandlers: {
			pmNative: {
				postMessage: async (m: Sent) => {
					sent.push(m);
					try {
						return { ok: true, value: await reply(m) };
					}
					catch (e) {
						return { ok: false, error: String((e as Error).message) };
					}
				}
			}
		}
	};
	return sent;
}

const boot = { prefs: { 'bilingualReader.targetLanguage': 'zh-CN' }, dataDir: '/app/Library/Application Support/PaperMirror', tempDir: '/app/tmp/PaperMirror' };

test('prefs are read from the boot copy at once and written through to the app', async () => {
	const sent = withBridge(() => null);
	const p = iosPlatform(boot);
	setPlatform(p);
	try {
		assert.equal(getPref('targetLanguage'), 'zh-CN', 'synchronous, from the app-injected prefs');
		const seen: unknown[] = [];
		p.prefs.observe('bilingualReader.debugLogging', v => seen.push(v));
		setPref('debugLogging', true);
		assert.equal(getPref('debugLogging'), true);
		assert.deepEqual(seen, [true]);
		await new Promise(r => setTimeout(r, 0));
		assert.deepEqual(sent.at(-1), { op: 'prefs.set', key: 'bilingualReader.debugLogging', value: true });
	}
	finally {
		setPlatform(null);
	}
});

test('API keys go to the Keychain through the credential store, never to prefs', async () => {
	const keychain = new Map<string, string>();
	const sent = withBridge(m => {
		if (m.op === 'secrets.search') return [...keychain].map(([username, password]) => ({ username, password }));
		if (m.op === 'secrets.add') return void keychain.set(m.username as string, m.password as string);
		if (m.op === 'secrets.modify') return void keychain.set(m.username as string, m.password as string);
		if (m.op === 'secrets.remove') return void keychain.delete(m.username as string);
		return null;
	});
	setPlatform(iosPlatform({ ...boot, prefs: {} }));
	try {
		await setApiKey('openai', 'sk-test-abc');
		clearKeyCache();
		assert.equal(await getApiKey('openai'), 'sk-test-abc');
		assert.ok([...keychain.values()].some(v => v.includes('sk-test-abc')), 'stored in the Keychain');
		assert.ok(!sent.some(m => m.op.startsWith('prefs.') && JSON.stringify(m).includes('sk-test-abc')), 'never sent as a pref');
	}
	finally {
		clearKeyCache();
		setPlatform(null);
	}
});

test('HTTP goes through the app (URLSession), and a cancelled request tells it', async () => {
	let release: () => void = () => {};
	const sent = withBridge(m => {
		if (m.op === 'http.request' && (m.url as string).endsWith('/echo')) {
			return { status: 200, text: JSON.stringify({ echoed: JSON.parse(m.body as string) }), finalURL: m.url };
		}
		if (m.op === 'http.request') return new Promise((_, reject) => (release = () => reject(new Error('cancelled'))));
		if (m.op === 'http.cancel') return release();
		return null;
	});
	setPlatform(iosPlatform({ ...boot, prefs: {} }));
	try {
		const r = await requestJSON('https://api.example.com/echo', {
			method: 'POST',
			headers: { Authorization: 'Bearer k' },
			body: { a: 1 },
			timeoutMs: 5000
		});
		assert.deepEqual(r.json, { echoed: { a: 1 } });
		const req = sent.find(m => m.op === 'http.request')!;
		assert.equal(req.method, 'POST');
		assert.equal((req.headers as Record<string, string>).Authorization, 'Bearer k');
		const ac = new AbortController();
		const pending = requestJSON('https://api.example.com/slow', { method: 'GET', headers: {}, timeoutMs: 5000, signal: ac.signal });
		await new Promise(r => setTimeout(r, 0));
		ac.abort();
		await assert.rejects(pending);
		assert.ok(sent.some(m => m.op === 'http.cancel'), 'the app is told to cancel');
	}
	finally {
		setPlatform(null);
	}
});

test('files: binary through base64, paths inside the app folder', async () => {
	const store = new Map<string, string>();
	const sent = withBridge(m => {
		if (m.op === 'fs.write') return void store.set(m.path as string, m.base64 as string);
		if (m.op === 'fs.read') return store.get(m.path as string);
		return null;
	});
	const p = iosPlatform(boot);
	const file = p.paths.join(p.paths.dataDir(), 'cache', 'a.bin');
	assert.equal(file, '/app/Library/Application Support/PaperMirror/cache/a.bin');
	assert.equal(p.paths.parent(file), '/app/Library/Application Support/PaperMirror/cache');
	assert.equal(p.paths.filename(file), 'a.bin');
	const bytes = new Uint8Array(70000).map((_, i) => i % 256);
	await p.files.write(file, bytes);
	assert.deepEqual(Array.from(await p.files.read(file)), Array.from(bytes));
	assert.equal(sent.find(m => m.op === 'fs.write')!.path, file);
	assert.equal(p.ui.confirm('t', 'x'), undefined, 'no modal dialogs: callers treat it as no');
});
