/**
 * 5.2.1: the interface follows Zotero's language and never mixes languages.
 *
 * Every UI string lives in locale/<lang>/papermirror.ftl; code asks for it with
 * getString, the settings window with data-l10n-id. These tests fail when a key
 * is missing from a locale, when English text carries Chinese (or the reverse
 * in code), or when a Chinese literal is hard-coded into a UI module again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getString, parseFtlValues } from '../../src/utils/l10n';
import { prefixSvgIds } from '../../src/ui/appIcon';
import { providerDisplayName } from '../../src/translation/providers/providerName';

const ROOT = process.cwd();
const LOCALES = ['en-US', 'zh-CN', 'zh-TW'] as const;
const CJK = /[一-鿿]/;
const ftl = (lang: string) => readFileSync(join(ROOT, 'locale', lang, 'papermirror.ftl'), 'utf8');
const keysOf = (text: string) => new Set([...text.matchAll(/^([a-z][\w-]*) =/gm)].map(m => m[1]!));

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
	});
}

test('every locale has exactly the same keys', () => {
	const en = keysOf(ftl('en-US'));
	for (const lang of LOCALES.slice(1)) {
		const other = keysOf(ftl(lang));
		assert.deepEqual([...en].filter(k => !other.has(k)), [], `missing in ${lang}`);
		assert.deepEqual([...other].filter(k => !en.has(k)), [], `only in ${lang}`);
	}
});

test('every key the code and the settings window use exists in every locale', () => {
	const used = new Set<string>();
	for (const file of walk(join(ROOT, 'src'))) {
		for (const m of readFileSync(file, 'utf8').matchAll(/getString\(\s*'([\w-]+)'/g)) used.add(m[1]!);
	}
	for (const m of readFileSync(join(ROOT, 'src/preferences/preferences.xhtml'), 'utf8').matchAll(/data-l10n-id="([\w-]+)"/g)) used.add(m[1]!);
	assert.ok(used.size > 200, `found ${used.size} keys`);
	for (const lang of LOCALES) {
		const have = keysOf(ftl(lang));
		assert.deepEqual([...used].filter(k => !have.has(k)), [], `missing in ${lang}`);
	}
});

test('English strings contain no Chinese', () => {
	const bad = ftl('en-US').split('\n').filter(l => !l.startsWith('#') && CJK.test(l));
	assert.deepEqual(bad, []);
});

test('Chinese strings use one term for the API key and full-width punctuation next to Chinese', () => {
	for (const lang of ['zh-CN', 'zh-TW']) {
		const values = ftl(lang).split('\n').filter(l => !l.startsWith('#') && / = /.test(l));
		assert.deepEqual(values.filter(l => /API Key/.test(l)), [], `${lang}: "API Key" mixed into Chinese`);
		assert.deepEqual(values.filter(l => /[一-鿿）][,;]/.test(l)), [], `${lang}: half-width punctuation`);
	}
});

// Literals that may stay as they are: language names written in their own
// language (the convention for language pickers).
const ENDONYMS = new Set(['简体中文', '繁體中文', '日本語', '中文', '한국어']);
// Not UI: prompts and instructions to the model, text-classification regexes,
// the export-file format notes, and a lookup table from labels to short codes.
const NOT_UI = [
	'translation/promptBuilder.ts',
	'translation/explainer.ts',
	'translation/residueRules.ts',
	'export/corpusJsonl.ts',
	'reader/blockBuilder.ts',
	'ui/barLabels.ts'
];

test('no Chinese is hard-coded into interface code', () => {
	const offenders: string[] = [];
	for (const file of walk(join(ROOT, 'src'))) {
		const rel = file.slice(ROOT.length + 5);
		if (NOT_UI.some(n => rel.endsWith(n))) continue;
		const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
		src.split('\n').forEach((line, i) => {
			const code = line.replace(/\/\/.*$/, '');
			if (/logger\.(debug|info|warn|error)/.test(code)) return; // logs are for developers
			for (const m of code.matchAll(/(['"`])((?:\\.|(?!\1).)*?)\1/g)) {
				const lit = m[2]!;
				if (CJK.test(lit) && !ENDONYMS.has(lit)) offenders.push(`${rel}:${i + 1}: ${lit.slice(0, 40)}`);
			}
		});
	}
	assert.deepEqual(offenders, []);
});

test('the settings window has no hard-coded Chinese outside comments', () => {
	const xhtml = readFileSync(join(ROOT, 'src/preferences/preferences.xhtml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
	const texts = [...xhtml.matchAll(/(?:label|value|placeholder)="([^"]*)"|>([^<>]+)</g)].map(m => (m[1] ?? m[2] ?? '').trim()).filter(t => CJK.test(t));
	assert.deepEqual(texts.filter(t => !ENDONYMS.has(t)), []);
});

test('fallbacks come from the English file and fill in variables', () => {
	const values = parseFtlValues('a-b = Page { $page } of { $total }\nc = x{""}\n    .label = attr\n# d = comment');
	assert.deepEqual(values, { 'a-b': 'Page { $page } of { $total }', c: 'x' });
	// No Fluent in the unit-test runtime: getString uses the English fallback.
	assert.equal(getString('papermirror-capsule-page-pos', { page: 3, total: 12 }), 'page 3 of 12');
	assert.equal(getString('papermirror-save-note'), 'Save to note');
	assert.equal(getString('no-such-key'), 'no-such-key');
});

test('provider names come from the UI language when they differ, else the registry', () => {
	assert.equal(providerDisplayName({ id: 'deepseek', displayName: 'DeepSeek' }), 'DeepSeek');
	assert.equal(providerDisplayName({ id: 'bing-free', displayName: 'x' }), 'Microsoft Translator');
	assert.equal(providerDisplayName({ id: 'groq', displayName: 'Groq' }), 'Groq');
});

test('the light and dark app icons get separate ids, and every reference still resolves', () => {
	for (const file of ['assets/icons/icon.svg', 'assets/icons/icon-dark.svg']) {
		const src = readFileSync(join(ROOT, file), 'utf8');
		const out = prefixSvgIds(src, 'pm-cmp-light');
		const ids = new Set([...out.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]!));
		assert.ok(ids.size >= 3);
		for (const id of ids) assert.ok(id.startsWith('pm-cmp-light-'), id);
		for (const m of out.matchAll(/url\(#([^)]+)\)|href="#([^"]+)"/g)) {
			const ref = m[1] ?? m[2]!;
			assert.ok(ids.has(ref), `${file}: dangling reference #${ref}`);
		}
	}
});
