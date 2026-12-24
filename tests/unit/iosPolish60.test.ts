/** iOS polish: fit to text, several services at once, the model list as data, the services' December 2026 models. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extentOf, fitForPage, fitTo, WHOLE_PAGE } from '../../src/web/pageFit';
import { EnginePool, parseEngines, type PoolManager } from '../../src/web/enginePool';
import { WholePaper } from '../../src/web/wholePaper';
import { pickProviderForPage } from '../../src/translation/providerPool';
import { catalogHasModel, MODEL_CATALOG } from '../../src/translation/providers/modelCatalog';
import { currentOfficialModel } from '../../src/translation/providers/modelMigrations';
import { advancedBody } from '../../src/translation/providers/anthropic';
import { geminiGenerationConfig } from '../../src/translation/providers/geminiNative';
import type { ProviderSettings } from '../../src/types/models';

test('fit to text: one window over the text, never narrower than it, never much larger', () => {
	const e = extentOf([[46, 288], [307, 550]], 595);
	const fit = fitTo(e);
	assert.ok(fit.scale > 1.08 && fit.scale < 1.14, String(fit.scale));
	assert.ok(fit.start <= e!.left && fit.start + 1 / fit.scale >= e!.right);
	assert.equal(fitTo(extentOf([[250, 340]], 595)), WHOLE_PAGE); // hardly any text: nothing to go by
	assert.equal(fitTo(extentOf([[10, 590]], 595)), WHOLE_PAGE);
	assert.equal(fitTo({ left: 0.3, right: 0.7 }).scale, 1.25);
});

test('fit to text: a page that reaches further out is not cut', () => {
	const paper = { left: 0.1, right: 0.9 }, wide = { left: 0.02, right: 0.9 };
	assert.deepEqual(fitForPage(paper, { left: 0.12, right: 0.7 }), fitTo(paper));
	const own = fitForPage(paper, wide);
	assert.ok(own.scale < fitTo(paper).scale && own.start <= 0.02);
});

const manager = (): PoolManager & { lanes: string[] } => ({
	lanes: [],
	providerThroughput: () => ({}),
	currentPageIndex: () => 0,
	setLaneCaps(caps) {
		this.lanes = Object.keys(caps);
	},
	setGlobalConcurrency: () => {},
	setPrefetchWindow: () => {}
});

test('several services: only those with a key, each page one owner, the same after a restart', async () => {
	const load = (on: boolean) => EnginePool.load('openai', ['deepseek', 'gemini', 'nonsense', 'bing-free'], on, async id => id !== 'gemini');
	const pool = await load(true), m = manager();
	pool.attach(m);
	assert.deepEqual([...pool.members], ['openai', 'deepseek']);
	assert.deepEqual(m.lanes, ['openai', 'deepseek']);
	const owners = Array.from({ length: 30 }, (_, i) => pool.canonical(i));
	assert.deepEqual(owners, Array.from({ length: 30 }, (_, i) => pickProviderForPage(['openai', 'deepseek'], i)));
	assert.equal(new Set(owners).size, 2);
	assert.equal(pool.pagesAtOnce, 4);
	// A page that keeps failing goes to the other service; where it is cached does not change.
	const before = pool.forPage(3);
	pool.rotate(3);
	assert.notEqual(pool.forPage(3), before);
	assert.equal(pool.canonical(3), owners[3]);
	// Switched off: the one service, as before; what the others translated is still found.
	const off = await load(false), m2 = manager();
	off.attach(m2);
	assert.deepEqual([...off.members], ['openai']);
	assert.deepEqual(m2.lanes, []);
	assert.equal(off.pagesAtOnce, 1);
	assert.ok(off.alsoCachedUnder(3).includes('deepseek'));
	assert.deepEqual(EnginePool.single('openai').alsoCachedUnder(0), []);
	assert.deepEqual(parseEngines('["a","a",3,""]'), ['a']);
	assert.deepEqual(parseEngines('nonsense'), []);
});

test('the whole paper with several services: pages overlap, each asked once', async () => {
	let open = 0, most = 0;
	const asked: number[] = [];
	const whole: WholePaper = new WholePaper(
		9,
		async i => {
			asked.push(i);
			most = Math.max(most, ++open);
			await new Promise(r => setTimeout(r, 5));
			open--;
			whole.note(i, 'done');
		},
		() => {},
		1000,
		3
	);
	const end = await whole.run(4);
	assert.equal(end.done, 9);
	assert.equal(most, 3);
	assert.deepEqual([...asked].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
	assert.equal(asked[0], 4);
});

const settings = (model: string): ProviderSettings => ({ providerId: 'x', apiBaseURL: '', apiKey: 'k', model, timeoutMs: 1000, customPrompt: '' });

test('Claude 5.6 cannot turn thinking off: adaptive at low effort; Sonnet 5.5 keeps its own way', () => {
	for (const m of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
		const b = advancedBody(settings(m), 1000);
		assert.deepEqual(b.thinking, { type: 'adaptive' }, m);
		assert.deepEqual(b.output_config, { effort: 'low' }, m);
		assert.equal('temperature' in b, false);
		assert.ok(catalogHasModel('anthropic', m));
	}
	assert.deepEqual(advancedBody(settings('claude-sonnet-5-5'), 1000).thinking, { type: 'between_tools' });
});

test('Gemini: models Google routes elsewhere are renamed, Helium takes a thinking level', () => {
	assert.equal(currentOfficialModel('gemini', 'gemini-4-argon'), 'gemini-4-carbon');
	assert.equal(currentOfficialModel('gemini', 'gemini-2.5-flash'), 'gemini-3.5-flash-lite');
	assert.equal(currentOfficialModel('gemini', 'gemini-2.5-pro'), 'gemini-3.8-flash');
	assert.deepEqual(geminiGenerationConfig(settings('gemini-helium')).thinkingConfig, { thinkingLevel: 'minimal' });
	assert.deepEqual(geminiGenerationConfig(settings('gemini-4-hydrogen')).thinkingConfig, { thinkingLevel: 'low' });
	for (const [id, entry] of Object.entries(MODEL_CATALOG)) {
		for (const m of entry.models) assert.equal(currentOfficialModel(id, m.id), m.id, `${id}/${m.id} is offered but renamed`);
	}
});
