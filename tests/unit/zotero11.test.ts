/**
 * 5.7.0 · Zotero 11 (Firefox 153): the password store has only the Async calls, scripts from the add-on's own
 * package need a flag, and the add-on says up to which version it runs. The rest is checked in a real Zotero
 * (.github/workflows/zotero-smoke.yml).
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { zoteroPlatform } from '../../src/platform/zotero';
import { setPlatform } from '../../src/platform/platform';
import { ReaderToolbarController } from '../../src/reader/readerToolbar';
import { clearKeyCache, getApiKey, setApiKey } from '../../src/security/credentialStore';

type Login = { username: string; password: string; init(...a: string[]): void };
const g = globalThis as Record<string, unknown>;

/** A password store as Zotero 11 has it, or as before. */
function store(form: 'async' | 'sync'): { kept: Login[]; logins: Record<string, unknown> } {
	const kept: Login[] = [];
	const modify = (a: Login, b: Login): void => void (kept[kept.indexOf(a)] = b), remove = (a: Login): void => void kept.splice(kept.indexOf(a), 1);
	const logins: Record<string, unknown> = {
		searchLoginsAsync: async () => [...kept],
		addLoginAsync: async (l: Login) => void kept.push(l),
		...(form === 'async'
			? { modifyLoginAsync: async (a: Login, b: Login) => modify(a, b), removeLoginAsync: async (a: Login) => remove(a) }
			: { modifyLogin: modify, removeLogin: remove })
	};
	return { kept, logins };
}

afterEach(() => {
	setPlatform(null);
	clearKeyCache();
	delete g.Services;
	delete g.Components;
	delete g.Zotero;
});

for (const form of ['async', 'sync'] as const) {
	test(`a key is kept, changed and removed in the password store (${form})`, async () => {
		const { kept, logins } = store(form), prefs = new Map<string, unknown>();
		g.Services = { logins };
		g.Components = {
			interfaces: {},
			classes: {
				'@mozilla.org/login-manager/loginInfo;1': {
					createInstance: () => ({
						init(this: Login, _o: string, _f: string, _r: string, u: string, p: string) {
							this.username = u;
							this.password = p;
						}
					})
				}
			}
		};
		g.Zotero = {
			debug() {},
			Prefs: { get: (k: string) => prefs.get(k), set: (k: string, v: unknown) => prefs.set(k, v), clear: (k: string) => prefs.delete(k) }
		};
		setPlatform(zoteroPlatform());
		assert.equal(await setApiKey('openai', 'one'), 'secure');
		assert.equal(await setApiKey('openai', 'two'), 'secure', 'never in plain text');
		assert.deepEqual(kept.map(l => l.password), ['two']);
		assert.equal(await getApiKey('openai'), 'two');
		assert.equal(await setApiKey('openai', ''), 'removed');
		assert.equal(kept.length, 0);
	});

	test(`removing the add-on removes its keys (${form})`, async () => {
		const { kept, logins } = store(form);
		kept.push({ username: 'openai', password: 'one', init() {} }, { username: 'deepl', password: 'two', init() {} });
		const scope: Record<string, unknown> = { Services: { logins, prefs: { getBranch: () => ({ deleteBranch() {} }) } } };
		vm.runInNewContext(`${readFileSync('bootstrap.js', 'utf8')}\nuninstall({}, 6);`, scope);
		await new Promise(r => setTimeout(r, 20));
		assert.equal(kept.length, 0);
	});
}

test('the add-on says it runs up to Zotero 11, and loads its script with the flag Firefox 153 asks for', () => {
	const manifest = JSON.parse(readFileSync('manifest.json', 'utf8')) as { applications: { zotero: Record<string, string> } };
	// Zotero turns off add-ons with no upper limit, "*", or one past the version out now.
	assert.equal(manifest.applications.zotero.strict_max_version, '11.*');
	assert.match(readFileSync(join('bootstrap.js'), 'utf8'), /content\/index\.js', \{ [^}]*allowUnsafeURL: true/);
});

test('a tab moved to another window keeps its translation; a tab that closed does not come back', () => {
	const bar = new ReaderToolbarController('x@y') as unknown as {
		sessions: Map<string, unknown>;
		modes: Map<string, string>;
		setMode(r: unknown, mode: string): Promise<void>;
		tabClosed(id: string): void;
	};
	const moved = { tabID: 'new', itemID: 1 }, other = { tabID: 'other', itemID: 1 }, opened: unknown[] = [];
	g.Zotero = { debug() {}, Reader: { _readers: [other, moved] } };
	bar.setMode = async (r, mode) => void opened.push([r, mode]);
	const session = (r: unknown) => ({ isFor: (x: unknown) => x === r, destroy() {} });
	bar.sessions.set('old', session(moved)).set('gone', session({ tabID: 'gone' }));
	bar.modes.set('old', 'overlay').set('gone', 'split');
	bar.tabClosed('old');
	bar.tabClosed('gone');
	bar.tabClosed('never-translated');
	assert.deepEqual(opened, [[moved, 'overlay']]);
	assert.equal(bar.sessions.size, 0);
});
