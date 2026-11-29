/**
 * 5.2.2: in side-by-side the toolbar's translate button is hidden (the pane's
 * brand icon would repeat it), and the brand icon opens the reading-mode menu.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TranslationPane } from '../../src/ui/translationPane';
import { getString } from '../../src/utils/l10n';

type Listener = (e: { stopPropagation(): void }) => void;
class FakeEl {
	attrs: Record<string, string> = {};
	children: FakeEl[] = [];
	listeners: Record<string, Listener[]> = {};
	constructor(readonly tagName: string) {}
	setAttribute(k: string, v: string): void {
		this.attrs[k] = v;
	}
	getAttribute(k: string): string | null {
		return this.attrs[k] ?? null;
	}
	removeAttribute(k: string): void {
		delete this.attrs[k];
	}
	appendChild(c: FakeEl): FakeEl {
		this.children.push(c);
		return c;
	}
	addEventListener(type: string, fn: Listener): void {
		(this.listeners[type] ??= []).push(fn);
	}
	click(): void {
		for (const fn of this.listeners.click ?? []) fn({ stopPropagation() {} });
	}
}

interface MenuItem {
	label: string;
	checked: boolean;
	onPick(): void;
}

function pane(callbacks: Record<string, unknown>) {
	const menus: { anchor: FakeEl; sections: { items: MenuItem[] }[] }[] = [];
	const self = Object.assign(Object.create(TranslationPane.prototype), {
		doc: { createElementNS: (_ns: string, n: string) => new FakeEl(n) }, // no DOMParser → glyph fallback
		strings: { title: 'PaperMirror' },
		callbacks,
		el: (tag: string, cls?: string) => {
			const e = new FakeEl(tag);
			if (cls) e.setAttribute('class', cls);
			return e;
		},
		openBarMenu: (anchor: FakeEl, sections: { items: MenuItem[] }[]) => menus.push({ anchor, sections })
	});
	return { icon: (self as { makeBrandIcon(): FakeEl }).makeBrandIcon(), menus };
}

test('the pane brand icon opens the reading-mode menu and switches mode (5.2.2)', () => {
	const picked: string[] = [];
	let toggled = 0;
	const { icon, menus } = pane({
		getViewMode: () => 'split',
		onPickViewMode: (m: string) => picked.push(m),
		onTogglePeekHover: () => toggled++,
		onToggleDimOriginal: () => toggled++
	});
	assert.equal(icon.tagName, 'button', 'a real button: keyboard and screen readers reach it');
	assert.equal(icon.attrs['aria-haspopup'], 'menu');
	assert.equal(icon.attrs.title, getString('papermirror-mode-pick'));
	icon.click();
	assert.equal(menus.length, 1);
	const [modes, options] = menus[0]!.sections;
	assert.deepEqual(modes!.items.map(i => i.label), ['original', 'overlay', 'split'].map(m => getString(`papermirror-mode-${m}`)));
	assert.deepEqual(modes!.items.map(i => i.checked), [false, false, true], 'the current mode is ticked');
	modes!.items[0]!.onPick();
	assert.deepEqual(picked, ['original'], 'back to the plain PDF from the pane');
	assert.deepEqual(options!.items.map(i => i.label), [getString('papermirror-peek-hover'), getString('papermirror-dim-original')]);
	options!.items.forEach(i => i.onPick());
	assert.equal(toggled, 2);
});

test('without mode callbacks the brand icon stays a plain mark', () => {
	const { icon, menus } = pane({});
	assert.equal(icon.tagName, 'span');
	icon.click();
	assert.equal(menus.length, 0);
});

test('the toolbar translate button is hidden in side-by-side and shown in the other modes (5.2.2)', async () => {
	const { ReaderToolbarController } = await import('../../src/reader/readerToolbar');
	const controller = new ReaderToolbarController('test@local') as unknown as { modes: Map<string, string>; refreshSwitcher(reader: unknown): void };
	const wrap = new FakeEl('div'), button = new FakeEl('button');
	const doc = { querySelectorAll: (sel: string) => sel === '.pm-compare-wrap' ? [wrap] : sel === '.pm-compare-btn' ? [button] : [] };
	const reader = { tabID: 't1', _iframeWindow: { document: doc } };
	for (const mode of ['split', 'overlay', 'original', 'split']) {
		controller.modes.set('t1', mode);
		controller.refreshSwitcher(reader);
		assert.equal(wrap.attrs['data-pm-mode'], mode);
	}
	const { readFileSync } = await import('node:fs');
	const src = readFileSync('src/reader/readerToolbar.ts', 'utf8');
	assert.match(src, /\.\$\{SWITCH_CLASS\}\[data-pm-mode="split"\] \{\s*display: none;/, 'split hides the button');
	assert.match(src, /wrap\.setAttribute\('data-pm-mode', this\.currentMode\(reader\)\)/, 'a re-rendered toolbar starts in the right state');
});

test('the mode button stays reachable: 28px target, and narrow panes do not hide it', async () => {
	const { readFileSync } = await import('node:fs');
	const css = readFileSync('src/ui/styles/translationPane.css', 'utf8');
	assert.match(css, /\.pm-brand-button \{[^}]*width: 28px;[^}]*height: 28px;/);
	// In side by side the toolbar button is hidden, so this is the only way to change mode.
	assert.doesNotMatch(css, /\.pm-bar \.pm-brand \{ display: none; \}/);
	assert.match(css, /\.pm-bar \.pm-brand:not\(\.pm-brand-button\) \{ display: none; \}/);
});
