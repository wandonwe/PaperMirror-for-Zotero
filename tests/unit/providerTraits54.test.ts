/**
 * 5.4: machine-translation engines come from one table (providerTraits). The
 * expectations below are what the five old hard-coded lists said for every
 * registered engine; a new engine must be classified here once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listProviders } from '../../src/translation/providers/registry';
import { providerNeedsModel } from '../../src/translation/providers/modelCatalog';
import { ZERO_SETUP_PROVIDERS } from '../../src/translation/providerAvailability';
import { isFreeMt, laneBandFor } from '../../src/translation/providerPool';
import {
	isFreeMachineTranslation,
	isMachineTranslationEngine,
	isPaidMachineTranslation,
	MACHINE_TRANSLATION_ENGINES
} from '../../src/translation/providers/providerTraits';

// The old lists: NO_MODEL_PROVIDERS / session raw path = bing, google, deepl;
// ZERO_SETUP_PROVIDERS / FREE_MT = bing, google; PAID_MT = deepl.
const OLD = { mt: new Set(['bing-free', 'google-free', 'deepl']), free: new Set(['bing-free', 'google-free']), paid: new Set(['deepl']) };

test('every registered engine keeps the classification the old lists gave it', () => {
	const ids = listProviders().map(p => p.id);
	assert.ok(ids.length >= 10, ids.join());
	for (const id of ids) {
		assert.equal(isMachineTranslationEngine(id), OLD.mt.has(id), `${id}: machine translation`);
		assert.equal(providerNeedsModel(id), !OLD.mt.has(id), `${id}: model choice`);
		assert.equal(ZERO_SETUP_PROVIDERS.has(id), OLD.free.has(id), `${id}: zero setup`);
		assert.equal(isFreeMt(id), OLD.free.has(id), `${id}: free MT lane`);
		assert.equal(isFreeMachineTranslation(id), OLD.free.has(id), `${id}: free`);
		assert.equal(isPaidMachineTranslation(id), OLD.paid.has(id), `${id}: paid MT`);
	}
	assert.deepEqual(Object.keys(MACHINE_TRANSLATION_ENGINES).sort(), [...OLD.mt].sort());
	assert.equal(isMachineTranslationEngine('toString'), false, 'no prototype keys');
});

test('the concurrency band still follows the engine type', () => {
	const band = (id: string, requiresApiKey: boolean) => laneBandFor({ id, requiresApiKey, local: false }, 'auto');
	assert.deepEqual(band('bing-free', false), band('google-free', false), 'free MT share one band');
	assert.notDeepEqual(band('deepl', true), band('openai', true), 'paid MT is not an LLM lane');
	assert.notDeepEqual(band('bing-free', false), band('deepl', true));
});

test('no engine id lists are hard-coded outside the table', () => {
	const walk = (d: string): string[] =>
		readdirSync(d).flatMap(n => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : n.endsWith('.ts') ? [join(d, n)] : []);
	const offenders = walk('src').filter(f => !f.endsWith('providerTraits.ts')).filter(f => {
		const src = readFileSync(f, 'utf8');
		return /\[\s*'bing-free',\s*'google-free'|new Set\(\[\s*'(?:bing-free|google-free|deepl)'/.test(src);
	});
	assert.deepEqual(offenders, []);
});
