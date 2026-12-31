/** The switch for asking the model whether a sentence goes on: off by default, to the user's own service, never for a look-up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sentenceJudge, type JudgeHost } from '../../src/reader/sentenceJudge';
import { ReaderSession } from '../../src/reader/readerSession';

const sent: string[] = [];
const host = (over: Partial<JudgeHost> = {}): JudgeHost => ({
	enabled: () => true,
	providerIds: () => ['bing-free', 'deepseek'],
	provider: id =>
		(id === 'bing-free' ?
			{ id, requiresApiKey: false, defaultBaseURL: '' } :
			{
				id,
				requiresApiKey: true,
				defaultBaseURL: 'https://api.example.test',
				complete: async (prompt: string) => (sent.push(`${id}:${prompt}`), '1:2')
			}) as never,
	settings: async id => ({ providerId: id, apiKey: 'k' }) as never,
	assertAllowed: () => {},
	readOnly: () => false,
	closed: () => false,
	...over
});

test('off, or with free translation only, there is nothing to ask', () => {
	assert.equal(sentenceJudge(host({ enabled: () => false })), undefined);
	assert.equal(sentenceJudge(host({ providerIds: () => ['bing-free'] })), undefined);
	assert.match(readFileSync('prefs.js', 'utf8'), /judgeSentences', false\)/);
});

test('it asks the first service in use that can answer', async () => {
	sent.length = 0;
	assert.equal(await sentenceJudge(host())!('END 1', 3), '1:2');
	assert.deepEqual(sent, ['deepseek:END 1']);
});

test('nothing is sent without a key, against local-only mode, for a look-up, or from a closed reader', async () => {
	sent.length = 0;
	const never: Partial<JudgeHost>[] = [
		{ settings: async id => ({ providerId: id, apiKey: '' }) as never },
		{
			assertAllowed: () => {
				throw new Error('local only');
			}
		},
		{ readOnly: page => page === 3 },
		{ closed: () => true }
	];
	for (const over of never) await assert.rejects(sentenceJudge(host(over))!('END 1', 3));
	assert.deepEqual(sent, []);
});

test('the reader hands it to the engine only while the switch is on', () => {
	const old = (globalThis as any).Zotero, prefs: Record<string, unknown> = { 'bilingualReader.provider': 'deepseek' };
	(globalThis as any).Zotero = { Prefs: { get: (key: string) => prefs[key] } };
	try {
		const session = Object.create(ReaderSession.prototype) as any;
		Object.assign(session, { pool: ['deepseek'], destroyed: false, lookedUp: new Set(), exportPins: new Set() });
		const deps = session.translationDeps();
		assert.equal(deps.judgeSeams, undefined);
		prefs['bilingualReader.judgeSentences'] = true;
		assert.equal(typeof deps.judgeSeams, 'function');
		prefs['bilingualReader.judgeSentences'] = false;
		assert.equal(deps.judgeSeams, undefined);
	}
	finally {
		(globalThis as any).Zotero = old;
	}
});
