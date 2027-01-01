/** The plugin's own free engines, as the engine's callers see them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canExplain, explainText } from 'trace-pdf/translate/explainer';
import { supportsCharBudget } from 'trace-pdf/translate/providers/types';
import type { ProviderSettings } from 'trace-pdf/types/models';
import { getProvider, listProviders } from '../../src/translation/providers/registry';

test('the free engines are registered first, and an unknown service falls back to one that needs no key', () => {
	assert.deepEqual(listProviders().slice(0, 2).map(p => p.id), ['bing-free', 'google-free']);
	assert.equal(new Set(listProviders().map(p => p.id)).size, listProviders().length);
	assert.equal(getProvider('gone').id, 'bing-free');
});

for (const id of ['bing-free', 'google-free']) {
	test(`${id}: no endpoint to configure, no length budget, no explanations`, async () => {
		const p = getProvider(id);
		assert.equal(p.endpointFor, undefined);
		assert.equal(p.displayBaseURL, undefined);
		assert.equal(supportsCharBudget(p), false);
		assert.equal(canExplain(p), false);
		await assert.rejects(explainText(p, {} as ProviderSettings, { text: 'hello', targetLanguage: 'zh-CN' }));
	});
}
