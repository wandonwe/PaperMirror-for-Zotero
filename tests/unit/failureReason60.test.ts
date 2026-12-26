// iOS audit 2026-12-24: a page whose every request failed said BAD_RESPONSE whatever the reason — without a
// key, the app never offered its settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TranslationManager } from '../../src/translation/translationManager';
import { PaperMirrorError, type PaperMirrorErrorCode } from '../../src/types/models';

async function page(fail: (call: number) => PaperMirrorErrorCode, poolSize = 1): Promise<{ code?: string; calls: number }> {
	let calls = 0, code: string | undefined;
	const blocks = Array.from({ length: 6 }, (_, i) => ({
		id: `b${i}`,
		pageIndex: 0,
		type: 'paragraph',
		sourceText: `This is an ordinary English sentence number ${i} about medical imaging in hospitals.`,
		readingOrder: i
	}));
	const manager = new TranslationManager(
		{
			extractPage: async () => blocks,
			translateRequest: async () => {
				const c = fail(calls++);
				throw new PaperMirrorError(c, c, { retryable: c === 'NETWORK' });
			},
			readCache: async () => null,
			writeCache: async () => {},
			getLanguages: () => ({ source: 'en', target: 'zh-CN' }),
			getDocumentTitle: () => 't',
			getGlossary: () => [],
			getNoTranslate: () => [],
			useContext: () => false,
			poolSize: () => poolSize,
			pageCount: () => 1
		} as never,
		{ onPageUpdate: (s: { error?: PaperMirrorError }) => (code = s.error?.code) } as never,
		{ prefetch: false } as never
	);
	await manager.ensurePage(0, 0, { foreground: true });
	return { code, calls };
}

for (const code of ['NO_API_KEY', 'INVALID_API_KEY', 'INVALID_MODEL', 'QUOTA_EXCEEDED'] as const) {
	test(`${code}: the page says so, and asks once`, async () => {
		assert.deepEqual(await page(() => code), { code, calls: 1 });
	});
}

test('no network: the page says so', async () => {
	assert.equal((await page(() => 'NETWORK')).code, 'NETWORK');
});

test('answers that cannot be used are still BAD_RESPONSE', async () => {
	assert.equal((await page(() => 'BAD_RESPONSE')).code, 'BAD_RESPONSE');
});

test('with another service to turn to the page goes on, and what the settings must answer for is said first', async () => {
	const r = await page(n => n === 0 ? 'INVALID_API_KEY' : 'NETWORK', 2);
	assert.equal(r.code, 'INVALID_API_KEY');
	assert.ok(r.calls > 1);
});
