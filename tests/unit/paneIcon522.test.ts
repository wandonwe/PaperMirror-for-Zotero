/**
 * 5.2.2: the pane's brand icon is the app icon (A + 文), light or dark by the
 * pane's theme — the same icon as the reader toolbar button.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TranslationPane } from '../../src/ui/translationPane';

class FakeEl {
	attrs: Record<string, string> = {};
	children: FakeEl[] = [];
	constructor(readonly nodeName: string, readonly source = '') {}
	setAttribute(k: string, v: string): void {
		this.attrs[k] = v;
	}
	removeAttribute(k: string): void {
		delete this.attrs[k];
	}
	appendChild(c: FakeEl): FakeEl {
		this.children.push(c);
		return c;
	}
}

/** A document whose DOMParser hands back the parsed source, so the real icon path runs. */
function fakeDoc(): Document {
	class Parser {
		parseFromString(source: string): { documentElement: FakeEl } {
			return { documentElement: new FakeEl('svg', source) };
		}
	}
	return {
		defaultView: { DOMParser: Parser },
		importNode: (n: FakeEl) => new FakeEl(n.nodeName, n.source),
		createElementNS: (_ns: string, n: string) => new FakeEl(n)
	} as unknown as Document;
}

function brandIcon(doc: Document): FakeEl {
	const self = Object.assign(Object.create(TranslationPane.prototype), {
		doc,
		strings: { title: 'PaperMirror' },
		callbacks: {},
		el: (tag: string, cls?: string) => {
			const e = new FakeEl(tag);
			if (cls) e.setAttribute('class', cls);
			return e;
		}
	});
	return (self as { makeBrandIcon(): FakeEl }).makeBrandIcon();
}

test('the pane brand icon is the app icon in a light and a dark appearance (5.2.2)', () => {
	const wrap = brandIcon(fakeDoc());
	assert.equal(wrap.attrs.class, 'pm-brand');
	assert.deepEqual(wrap.children.map(c => c.attrs.class), ['pm-app-icon pm-app-icon--light', 'pm-app-icon pm-app-icon--dark']);
	assert.match(wrap.children[0]!.source, /id="pm-brand-\d+-light-bg"/, 'ids are prefixed');
	// Two panes in one document must not share ids.
	const again = brandIcon(fakeDoc());
	assert.notEqual(wrap.children[0]!.source.match(/id="(pm-brand-\d+)/)![1], again.children[0]!.source.match(/id="(pm-brand-\d+)/)![1]);
});

test('the pane shows the appearance matching its theme', () => {
	const css = readFileSync(join(process.cwd(), 'src/ui/styles/translationPane.css'), 'utf8');
	assert.match(css, /\.pm-brand \.pm-app-icon--dark,\s*\.pm-bilingual-pane\[data-pm-theme="dark"\] \.pm-brand \.pm-app-icon--light \{\s*display: none;/);
	assert.match(css, /\.pm-bilingual-pane\[data-pm-theme="dark"\] \.pm-brand \.pm-app-icon--dark \{\s*display: block;/);
});
