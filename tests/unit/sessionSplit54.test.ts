/**
 * 5.4: cache identity and the request path, moved out of readerSession.ts.
 *
 * The golden file name and context hash below were computed with the session's
 * old inline assembly; if the moved code changed a single field, every cached
 * page and segment would silently miss and be paid for again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageFileName, segmentContextHash } from '../../src/cache/cacheSchema';
import { configIdentityOf, pageCacheKeyParts, segmentContextParts, settingsIdentityHash } from '../../src/reader/cacheIdentity';
import { providerEndpointAllowed, requestTimeoutMs, sendTranslationRequest, type RequestExitDeps } from '../../src/reader/requestExit';
import { getProvider } from '../../src/translation/providers/registry';
import { PaperMirrorError, type ProviderSettings, type TranslationRequest } from '../../src/types/models';

const settings = {
	providerId: 'openai',
	model: 'gpt-6-luna',
	apiBaseURL: 'https://api.openai.com/v1',
	apiPath: '',
	reasoning: 'minimal',
	temperature: 0,
	maxOutputTokens: 4000
};
const identity = {
	attachmentKey: 'ABCD1234',
	fileHash: '',
	settings,
	config: configIdentityOf({ customPrompt: 'Be terse.', glossary: '[{"source":"CT","target":"CT"}]', noTranslate: 'RetainNet' }),
	useContext: true,
	promptVersion: 7
};

test('page keys and segment contexts are the same as the session built them', () => {
	const page = pageCacheKeyParts({ ...identity, pageIndex: 2, languages: { source: 'en', target: 'zh-CN' }, texts: ['Hello.', 'World.'] });
	assert.equal(
		pageFileName(page),
		'page-2_en_zh-CN_openai_gpt-6-luna_v7_pddc556bb0068243c_g2ab4ef8bf42bcdef_nd574c84712da4ca2_s0b32ed2affe1c5d1_659b565f7a5f0830.json'
	);
	assert.equal(page.fileHash, 'nohash', 'unknown file hash');
	assert.equal(segmentContextHash(segmentContextParts(identity)), '742402bc24c873c5');
	// maxOutputTokens is not identity (2.1.7); useContext is.
	assert.equal(settingsIdentityHash({ ...settings, maxOutputTokens: 8000 }, true), settingsIdentityHash(settings, true));
	assert.notEqual(settingsIdentityHash(settings, false), settingsIdentityHash(settings, true));
});

function request(pageIndex?: number): TranslationRequest {
	return {
		blocks: [{ id: 'b1', text: 'x'.repeat(1000) }],
		sourceLanguage: 'en',
		targetLanguage: 'zh-CN',
		...(pageIndex === undefined ? {} : { pageIndex })
	} as TranslationRequest;
}

function deps(over: Partial<RequestExitDeps> = {}, log: string[] = []): RequestExitDeps {
	return {
		pool: () => ['openai', 'deepseek'],
		providerForPage: p => (log.push(`page:${p}`), 'deepseek'),
		defaultProvider: () => 'openai',
		providerSettingsFor: async id => ({ providerId: id, model: 'm', apiKey: 'k', timeoutMs: 60000 }) as ProviderSettings,
		localOnly: () => false,
		translateUnits: async (req, raw) => (log.push('units'), raw(req)),
		...over
	};
}

/** Stub a provider's translate for one test; returns what it was called with. */
function stub(id: string) {
	const provider = getProvider(id) as { translate: (...a: unknown[]) => Promise<unknown> };
	const original = provider.translate;
	const calls: { settings: ProviderSettings }[] = [];
	provider.translate = async (_req: unknown, s: unknown) => {
		calls.push({ settings: s as ProviderSettings });
		return { translations: [] };
	};
	return { calls, restore: () => provider.translate = original };
}

test('the request goes to the hedge target, else the page owner, else the configured provider', async () => {
	for (const id of ['openai', 'deepseek']) {
		const s = stub(id);
		try {
			const log: string[] = [];
			await sendTranslationRequest(deps({}, log), request(3), new AbortController().signal, id === 'openai' ? { provider: 'openai' } : undefined);
			assert.equal(s.calls.length, 1, id);
			assert.deepEqual(log.filter(l => l.startsWith('page')), id === 'openai' ? [] : ['page:3']);
		}
		finally {
			s.restore();
		}
	}
	const s = stub('openai');
	try {
		await sendTranslationRequest(deps(), request(), new AbortController().signal, { provider: 'not-in-pool' });
		assert.equal(s.calls.length, 1, 'no page, unknown hedge → the configured provider');
	}
	finally {
		s.restore();
	}
});

test('machine translation goes raw; language models go through sentence units; timeouts scale with the payload', async () => {
	const deepl = stub('deepl'), openai = stub('openai');
	try {
		const log: string[] = [];
		await sendTranslationRequest(deps({ defaultProvider: () => 'deepl' }, log), request(), new AbortController().signal);
		assert.deepEqual(log, [], 'deepl: raw');
		await sendTranslationRequest(deps({}, log), request(), new AbortController().signal);
		assert.deepEqual(log, ['units']);
		assert.equal(openai.calls[0]!.settings.timeoutMs, requestTimeoutMs(60000, 1000));
	}
	finally {
		deepl.restore();
		openai.restore();
	}
	assert.equal(requestTimeoutMs(60000, 1000), 60000);
	assert.equal(requestTimeoutMs(60000, 5000), 80000);
	assert.equal(requestTimeoutMs(60000, 50000), 120000, 'capped below the 150 s idle watchdog');
});

test('a missing key and a remote endpoint in local-only mode are refused before sending', async () => {
	const s = stub('openai');
	try {
		await assert.rejects(
			sendTranslationRequest(
				deps({ providerSettingsFor: async id => ({ providerId: id, model: 'm', apiKey: '', timeoutMs: 1 }) as ProviderSettings }),
				request(),
				new AbortController().signal
			),
			(e: unknown) => e instanceof PaperMirrorError && e.code === 'NO_API_KEY'
		);
		await assert.rejects(
			sendTranslationRequest(deps({ localOnly: () => true }), request(), new AbortController().signal),
			(e: unknown) => e instanceof PaperMirrorError && e.code === 'HTTP_INSECURE'
		);
		assert.equal(s.calls.length, 0, 'nothing sent');
	}
	finally {
		s.restore();
	}
	const local = { providerId: 'ollama', model: 'm', apiBaseURL: 'http://localhost:11434/v1', timeoutMs: 1 } as ProviderSettings;
	assert.equal(providerEndpointAllowed(local, '', true), true);
	assert.equal(providerEndpointAllowed({ ...local, apiBaseURL: 'https://example.com/v1' }, '', true), false);
	assert.equal(providerEndpointAllowed({ ...local, apiBaseURL: 'https://example.com/v1' }, '', false), true);
});
