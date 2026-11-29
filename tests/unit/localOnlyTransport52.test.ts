import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestJSON, requestText, isLoopbackHost } from '../../src/translation/providers/httpClient';
import { getProvider } from '../../src/translation/providers/registry';
import { PaperMirrorError } from '../../src/types/models';

type Call = { method: string; url: string };

function mockZotero(localOnly: boolean, responseURL?: (url: string) => string): Call[] {
	const calls: Call[] = [];
	(globalThis as Record<string, any>).Zotero = {
		Prefs: { get: (key: string) => key.endsWith('.localOnlyMode') ? localOnly : undefined },
		HTTP: {
			request: async (method: string, url: string) => {
				calls.push({ method, url });
				return { status: 200, responseText: '{"ok":true}', response: null, responseURL: responseURL?.(url) ?? url };
			}
		}
	};
	return calls;
}

const refused = (e: unknown): boolean => e instanceof PaperMirrorError && e.code === 'HTTP_INSECURE' && /Nothing was sent/.test(e.message);

test('local-only mode is enforced on the URL actually requested (5.2, 审核 F-1 / F-2)', async () => {
	const calls = mockZotero(true);
	try {
		await assert.rejects(requestText('https://www.bing.com/translator', { timeoutMs: 1000 }), refused);
		await assert.rejects(requestJSON('https://api.example.com/v1/chat', { headers: {}, body: { t: 'x' }, timeoutMs: 1000 }), refused);
		assert.deepEqual(calls, [], 'nothing left the computer');
		assert.deepEqual((await requestJSON('http://localhost:11434/v1/chat', { headers: {}, body: {}, timeoutMs: 1000 })).json, { ok: true });
		assert.deepEqual((await requestJSON('http://127.0.0.1:8080/x', { headers: {}, body: {}, timeoutMs: 1000 })).json, { ok: true });
	}
	finally {
		delete (globalThis as Record<string, any>).Zotero;
	}
});

test('local-only mode refuses a redirect off this computer', async () => {
	mockZotero(true, () => 'https://www.example.com/landing');
	try {
		await assert.rejects(requestJSON('http://localhost:1234/v1', { headers: {}, body: {}, timeoutMs: 1000 }), refused);
	}
	finally {
		delete (globalThis as Record<string, any>).Zotero;
	}
});

test('bing-free with a localhost Base URL no longer fetches the public session page in local-only mode', async () => {
	const calls = mockZotero(true);
	try {
		const provider = getProvider('bing-free');
		await provider.translate(
			{
				pageIndex: 0,
				sourceLanguage: 'en',
				targetLanguage: 'zh-CN',
				documentTitle: '',
				previousContext: '',
				blocks: [{ id: 'b', type: 'paragraph', text: 'Hello world.' }],
				glossary: []
			},
			{ providerId: 'bing-free', apiBaseURL: 'http://localhost:9999', apiKey: '', model: '', timeoutMs: 1000 } as never,
			{ signal: new AbortController().signal }
		).catch(() => undefined);
		const off = calls.filter(c => !isLoopbackHost(new URL(c.url).hostname));
		assert.deepEqual(off, [], `requests left the computer: ${off.map(c => c.url).join(', ')}`);
	}
	finally {
		delete (globalThis as Record<string, any>).Zotero;
	}
});

test('without local-only mode the transport is unchanged', async () => {
	const calls = mockZotero(false);
	try {
		await requestText('https://www.bing.com/translator', { timeoutMs: 1000 });
		assert.equal(calls.length, 1);
	}
	finally {
		delete (globalThis as Record<string, any>).Zotero;
	}
});

test('isLoopbackHost', () => {
	for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '[::1]', '::1', 'app.localhost']) assert.equal(isLoopbackHost(h), true, h);
	for (const h of ['localhost.example.com', '128.0.0.1', '10.0.0.1', 'www.bing.com', '']) assert.equal(isLoopbackHost(h), false, h);
});
