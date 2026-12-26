/**
 * TRACE 6.0 (iOS brand): the app is DuoLeaf — 霜叶 on Simplified Chinese systems,
 * 霜葉 on Traditional, DuoLeaf elsewhere — with a light, a dark and a tinted icon,
 * and since 12-26 the project, its targets and what it keeps go by that name too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const IOS = join(process.cwd(), 'ios');
const read = (p: string) => readFileSync(join(IOS, p), 'utf8');

test('the name under the icon follows the system language (DuoLeaf)', () => {
	const info = JSON.parse(read('DuoLeaf/InfoPlist.xcstrings')) as {
		strings: Record<string, { localizations: Record<string, { stringUnit: { value: string } }> }>;
	};
	for (const key of ['CFBundleDisplayName', 'CFBundleName']) {
		const l = info.strings[key]?.localizations;
		assert.ok(l, key);
		assert.equal(l['zh-Hans']?.stringUnit.value, '霜叶');
		assert.equal(l['zh-Hant']?.stringUnit.value, '霜葉');
		assert.equal(l['en']?.stringUnit.value, 'DuoLeaf');
	}
	const project = read('project.yml');
	// the app and its Live Activity extension both read the localized name
	assert.equal(project.match(/LSHasLocalizedDisplayName: true/g)?.length, 2);
	assert.match(project.slice(project.indexOf('  DuoLeafWidgets:')), /DuoLeaf\/InfoPlist\.xcstrings/);
	assert.match(read('Config/App.xcconfig'), /^PM_APP_NAME = DuoLeaf$/m);
});

test('the app icon has light, dark and tinted 1024 px looks; the old layered icon is gone', () => {
	const set = 'DuoLeaf/Assets.xcassets/AppIcon.appiconset';
	const contents = JSON.parse(read(`${set}/Contents.json`)) as { images: { filename: string; size: string; appearances?: { value: string }[] }[] };
	const looks = contents.images.map(i => i.appearances?.[0]?.value ?? 'light').sort();
	assert.deepEqual(looks, ['dark', 'light', 'tinted']);
	for (const image of contents.images) {
		assert.equal(image.size, '1024x1024');
		const png = readFileSync(join(IOS, set, image.filename));
		assert.equal(png.readUInt32BE(16), 1024); // IHDR width
		assert.equal(png.readUInt32BE(20), 1024); // IHDR height
	}
	assert.ok(!existsSync(join(IOS, 'DuoLeaf/AppIcon.icon')));
	const brand = JSON.parse(read('DuoLeaf/Assets.xcassets/BrandMark.imageset/Contents.json')) as { images: { appearances?: { value: string }[] }[] };
	assert.equal(brand.images.filter(i => i.appearances?.[0]?.value === 'dark').length, 3);
});

test('the project goes by DuoLeaf; the old name is left only where old data is taken over', () => {
	const project = read('project.yml');
	assert.match(project, /^name: DuoLeaf$/m);
	assert.match(project, /^ {2}DuoLeaf:$/m);
	assert.match(project, /^ {2}DuoLeafWidgets:$/m);
	assert.match(project, /CFBundleURLSchemes: \[pm-open\]|pm-open/);
	const left = readdirSync(IOS, { recursive: true, withFileTypes: true }).filter(f =>
		f.isFile() && /\.(swift|yml|xcconfig|example|xcstrings|json|entitlements|xcprivacy)$/.test(f.name) && f.name !== 'Local.xcconfig'
	).map(f => join(f.parentPath, f.name)).filter(f => !/[/\\](Web|build)[/\\]|\.xcodeproj/.test(f)).filter(f =>
		/papermirror/i.test(f.slice(IOS.length)) || /papermirror/i.test(readFileSync(f, 'utf8'))
	);
	assert.deepEqual(left.map(f => f.split(/[/\\]/).pop()).sort(), ['FormerName.swift', 'FormerNameTests.swift']);
	// Before anything reads the settings.
	assert.match(read('DuoLeaf/DuoLeafApp.swift'), /init\(\) \{\s*FormerName\.takeOver\(\)\s*let store/);
});

test('every translation service has the icon the Zotero add-on shows', () => {
	const ids = [...read('DuoLeaf/TranslationSettings.swift').matchAll(/\.init\(id: "([^"]+)"/g)].map(m => m[1]!).filter(id => id !== 'openai-compatible');
	assert.ok(ids.length >= 12);
	for (const id of ids) {
		const dir = `DuoLeaf/Assets.xcassets/Providers/provider-${id}.imageset`;
		const { images } = JSON.parse(read(`${dir}/Contents.json`)) as { images: { filename: string }[] };
		for (const i of images) assert.ok(existsSync(join(IOS, dir, i.filename)), `${id}: ${i.filename}`);
	}
});
