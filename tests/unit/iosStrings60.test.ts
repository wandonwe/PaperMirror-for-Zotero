/**
 * TRACE 6.0 (iOS M4b): the app speaks the reader's language.
 * - Every Chinese string the Swift code shows is in the string catalog, with
 *   English and Traditional Chinese, and the same placeholders.
 * - The reader page's own strings follow the app's language.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { appLocale, applyAppLocale } from '../../src/web/locale';
import { getString } from '../../src/utils/l10n';

const IOS = join(process.cwd(), 'ios', 'PaperMirror');
const CJK = /[\u4e00-\u9fff]/;
type Catalog = {
	sourceLanguage: string;
	strings: Record<string, { shouldTranslate?: boolean; localizations?: Record<string, { stringUnit: { value: string } }> }>;
};

/** "第 \(page) 页" → "第 {} 页"; "第 %@ 页" / "%2$lld" → "第 {} 页". */
const shape = (s: string) => s.replace(/\\\([^)]*\)/g, '{}').replace(/%(\d\$)?(@|lld|d)/g, '{}');
const placeholders = (s: string) => (s.match(/%(\d\$)?(@|lld|d)/g) ?? []).length;

function swiftStrings(): string[] {
	const out: string[] = [];
	// M5d: the widget extension and the shared code show strings too.
	const dirs = [IOS, join(IOS, '..', 'PaperMirrorWidgets'), join(IOS, '..', 'Shared')];
	for (const f of dirs.flatMap(d => readdirSync(d).filter(f => f.endsWith('.swift')).map(f => join(d, f)))) {
		for (const line of readFileSync(f, 'utf8').split('\n')) {
			// Comments, and raw strings (#"…"#: expressions, never shown).
			if (/^\s*\/\//.test(line) || line.includes('#"')) continue;
			for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) if (m[1] && CJK.test(m[1])) out.push(m[1]);
		}
	}
	return out;
}

test('every Chinese string in the Swift code is in the catalog, translated to en and zh-Hant (M4b)', () => {
	const cat = JSON.parse(readFileSync(join(IOS, 'Localizable.xcstrings'), 'utf8')) as Catalog;
	assert.equal(cat.sourceLanguage, 'zh-Hans');
	const keys = new Map(Object.keys(cat.strings).map(k => [shape(k), k]));
	const used = swiftStrings();
	assert.ok(used.length >= 35, `found ${used.length}`);
	const missing = used.filter(s => !keys.has(shape(s)));
	assert.deepEqual(missing, []);
	for (const [key, entry] of Object.entries(cat.strings)) {
		if (entry.shouldTranslate === false) continue;
		for (const lang of ['en', 'zh-Hant']) {
			const value = entry.localizations?.[lang]?.stringUnit.value;
			assert.ok(value, `${key}: no ${lang}`);
			assert.equal(placeholders(value), placeholders(key), `${key} → ${lang}: placeholders`);
			if (lang === 'en') assert.ok(!CJK.test(value), `${key}: English has Chinese`);
		}
	}
	const info = JSON.parse(readFileSync(join(IOS, 'InfoPlist.xcstrings'), 'utf8')) as Catalog;
	assert.ok(info.strings.NSLocalNetworkUsageDescription?.localizations?.en);
});

test('the reader page follows the app language: zh-Hans, zh-Hant, English (M4b)', () => {
	assert.equal(appLocale('zh-Hans'), 'zh-CN');
	assert.equal(appLocale('zh-Hant'), 'zh-TW');
	assert.equal(appLocale('zh-HK'), 'zh-TW');
	assert.equal(appLocale('en'), 'en');
	assert.equal(appLocale(undefined), 'en');
	applyAppLocale('zh-Hans');
	assert.match(getString('papermirror-kept-mark-failed'), /[\u4e00-\u9fff]/);
	applyAppLocale('zh-Hant');
	assert.match(getString('papermirror-kept-mark-failed'), /\u8b6f/); // 譯
	applyAppLocale('en');
	assert.match(getString('papermirror-kept-mark-failed'), /^Not translated/);
});
