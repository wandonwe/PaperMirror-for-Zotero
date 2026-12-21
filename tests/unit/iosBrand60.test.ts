/**
 * TRACE 6.0 (iOS brand): the app is DuoLeaf — 霜叶 on Simplified Chinese systems,
 * 霜葉 on Traditional, DuoLeaf elsewhere — with a light, a dark and a tinted icon,
 * while every internal name stays PaperMirror (old keys, paths, CI hooks).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const IOS = join(process.cwd(), 'ios');
const read = (p: string) => readFileSync(join(IOS, p), 'utf8');

test('the name under the icon follows the system language (DuoLeaf)', () => {
	const info = JSON.parse(read('PaperMirror/InfoPlist.xcstrings')) as {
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
	assert.match(project.slice(project.indexOf('  PaperMirrorWidgets:')), /PaperMirror\/InfoPlist\.xcstrings/);
	assert.match(read('Config/App.xcconfig'), /^PM_APP_NAME = DuoLeaf$/m);
});

test('the app icon has light, dark and tinted 1024 px looks; the old layered icon is gone', () => {
	const set = 'PaperMirror/Assets.xcassets/AppIcon.appiconset';
	const contents = JSON.parse(read(`${set}/Contents.json`)) as { images: { filename: string; size: string; appearances?: { value: string }[] }[] };
	const looks = contents.images.map(i => i.appearances?.[0]?.value ?? 'light').sort();
	assert.deepEqual(looks, ['dark', 'light', 'tinted']);
	for (const image of contents.images) {
		assert.equal(image.size, '1024x1024');
		const png = readFileSync(join(IOS, set, image.filename));
		assert.equal(png.readUInt32BE(16), 1024); // IHDR width
		assert.equal(png.readUInt32BE(20), 1024); // IHDR height
	}
	assert.ok(!existsSync(join(IOS, 'PaperMirror/AppIcon.icon')));
	const brand = JSON.parse(read('PaperMirror/Assets.xcassets/BrandMark.imageset/Contents.json')) as { images: { appearances?: { value: string }[] }[] };
	assert.equal(brand.images.filter(i => i.appearances?.[0]?.value === 'dark').length, 3);
});

test('internal names stay PaperMirror (old users keep their keys, library and links; CI hooks unchanged)', () => {
	const project = read('project.yml');
	assert.match(project, /^name: PaperMirror$/m);
	assert.match(project, /^ {2}PaperMirror:$/m);
	assert.match(project, /^ {2}PaperMirrorWidgets:$/m);
	assert.match(project, /CFBundleURLSchemes: \[pm-open\]|pm-open/);
	const swift = ['PaperMirror/NativeBridge.swift', 'PaperMirror/DocumentStore.swift'].map(read).join('\n');
	assert.match(swift, /PaperMirror\.apiKeys/);
	assert.match(swift, /PaperMirror\.library/);
	assert.match(swift, /PaperMirror\.prefs/);
});
