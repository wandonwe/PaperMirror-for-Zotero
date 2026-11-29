import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_MARK_SHAPES, createBrandMark } from '../../src/ui/brandMark';

class FakeEl {
	attrs: Record<string, string> = {};
	children: FakeEl[] = [];
	constructor(readonly name: string) {}
	setAttribute(k: string, v: string): void {
		this.attrs[k] = v;
	}
	appendChild(c: FakeEl): FakeEl {
		this.children.push(c);
		return c;
	}
}
const fakeDoc = () => ({ createElementNS: (_ns: string, n: string) => new FakeEl(n) }) as unknown as Document;

test('the toolbar glyph is a monochrome template: it takes the text colour, so it follows light and dark mode', () => {
	const svg = createBrandMark(fakeDoc()) as unknown as FakeEl;
	assert.equal(svg.attrs.viewBox, '0 0 16 16');
	assert.equal(svg.attrs.stroke, 'currentColor');
	assert.equal(svg.attrs.fill, 'none');
	assert.equal(svg.children.length, BRAND_MARK_SHAPES.length);
	for (const child of svg.children) {
		assert.ok(!('fill' in child.attrs) && !('stroke' in child.attrs), `${child.name} carries no colour of its own`);
	}
});

test('the app icon draws its letters as paths and references nothing outside the file', () => {
	const icon = readFileSync(join(process.cwd(), 'assets/icons/icon.svg'), 'utf8');
	assert.match(icon, /<title>PaperMirror<\/title>/);
	assert.doesNotMatch(icon, /<text\b|<image\b|font-family/, 'no fonts or images: renders the same everywhere');
	assert.doesNotMatch(icon, /(href|src)="(?!#)/, 'no external references');
	assert.match(icon, /viewBox="0 0 128 128"/);
});
