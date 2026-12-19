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

function testPlatform() {
	const prefs = new Map<string, unknown>();
	const lines: string[] = [];
	const saved: SecretEntry[] = [];
	const calls: { method: string; url: string; body: string | null }[] = [];
	const p: Platform = {
		id: 'test',
		prefs: { get: k => prefs.get(k), set: (k, v) => void prefs.set(k, v), clear: k => void prefs.delete(k), observe: () => 'x', unobserve: () => {} },
		log: { error: l => void lines.push('E ' + l), debug: l => void lines.push('D ' + l) },
		secrets: {
			search: async () => saved,
			add: async (username, password) => void saved.push({ username, password }),
			modify: (e, username, password) => Object.assign(e, { username, password }),
			remove: e => void saved.splice(saved.indexOf(e), 1)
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
	return { p, prefs, lines, saved, calls };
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
