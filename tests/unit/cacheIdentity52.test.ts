import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReaderSession } from '../../src/reader/readerSession';
import { blockSegmentHash, pageTableHeaders } from 'trace-pdf/translate/translationManager';
import { unitNamespace } from 'trace-pdf/structure/cacheIdentity';
import type { SourceBlock } from 'trace-pdf/types/models';

function withPrefs<T>(prefs: Record<string, unknown>, fn: () => T): T {
	const g = globalThis as Record<string, any>, old = g.Zotero;
	g.Zotero = { Prefs: { get: (key: string) => prefs[key.replace(/^extensions\.zotero\./, '')] } };
	try {
		return fn();
	} finally {
		g.Zotero = old;
	}
}

test('cross-page context identity ignores settings that do not change the translation (5.2, 审核 D-03)', () => {
	const prefs: Record<string, unknown> = {
		'bilingualReader.providerProfiles': JSON.stringify({ deepseek: { model: 'deepseek-chat' }, openai: { model: 'gpt-x' } }),
		'bilingualReader.parallelProviders': '[]',
		'bilingualReader.provider': 'deepseek',
		'bilingualReader.customPrompt': '',
		'bilingualReader.glossaryGlobal': '[]',
		'bilingualReader.noTranslateList': '',
		'bilingualReader.useContext': true
	};
	const session = Object.create(ReaderSession.prototype) as { continuityNamespace(): string };
	const before = withPrefs(prefs, () => session.continuityNamespace());
	prefs['bilingualReader.providerProfiles'] = JSON.stringify({ deepseek: { model: 'deepseek-chat' }, openai: { model: 'gpt-y' } });
	prefs['bilingualReader.parallelProviders'] = JSON.stringify(['openai']);
	assert.equal(
		withPrefs(prefs, () => session.continuityNamespace()),
		before,
		"another provider's model and a new parallel provider do not re-key context blocks"
	);
	prefs['bilingualReader.customPrompt'] = 'Use British spelling.';
	assert.notEqual(withPrefs(prefs, () => session.continuityNamespace()), before, 'the custom prompt does');
});

test('a sentence unit is keyed by the provider that translates it', () => {
	const config = { customPromptHash: 'c', glossaryHash: 'g', noTranslateHash: 'n' };
	const t = { providerId: 'deepseek', model: 'deepseek-chat', settingsHash: 's' };
	const langs = { source: 'en', target: 'zh-CN' };
	const a = unitNamespace(config, true, t, 4, langs);
	assert.equal(unitNamespace(config, true, { ...t }, 4, langs), a);
	assert.notEqual(unitNamespace(config, true, { ...t, model: 'deepseek-reasoner' }, 4, langs), a);
	assert.notEqual(unitNamespace(config, true, { ...t, providerId: 'openai' }, 4, langs), a);
	assert.notEqual(unitNamespace(config, true, t, 4, { source: 'en', target: 'en' }), a);
});

test('a table cell is keyed with its row and column headers; other blocks keep their key (5.2, 审核 D-07)', () => {
	const cell = (
		id: string,
		row: number,
		col: number,
		text: string
	): SourceBlock => ({
		id,
		pageIndex: 0,
		order: row * 10 + col,
		type: 'paragraph',
		sourceText: text,
		tableId: 't0',
		tableRow: row,
		tableCol: col
	} as SourceBlock);
	const doseTable = [cell('a', 0, 0, 'Dose'), cell('b', 0, 1, 'Mean'), cell('c', 1, 0, '10 mg'), cell('d', 1, 1, '3.2')];
	const ageTable = [cell('a', 0, 0, 'Age group'), cell('b', 0, 1, 'Mean'), cell('c', 1, 0, '40–49'), cell('d', 1, 1, '3.2')];
	const key = (blocks: SourceBlock[], id: string) => blockSegmentHash(blocks.find(b => b.id === id)!, 'en', 'zh-CN', pageTableHeaders(blocks).get(id));
	assert.notEqual(key(doseTable, 'd'), key(ageTable, 'd'), 'same text "3.2" under different headers is another translation');
	const para: SourceBlock = { id: 'p', pageIndex: 0, order: 0, type: 'paragraph', sourceText: 'A paragraph outside any table.' };
	assert.equal(
		blockSegmentHash(para, 'en', 'zh-CN', pageTableHeaders([para]).get('p')),
		blockSegmentHash(para, 'en', 'zh-CN'),
		'non-table blocks keep their old key'
	);
});
