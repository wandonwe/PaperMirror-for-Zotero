/**
 * 5.3.0: a session is torn down completely even when the reader's documents
 * are already dead.
 *
 * Zotero closes the tab before it tells us, so removing our listeners from the
 * reader's document threw "can't access dead object" — the first step of
 * destroy(). Everything after it was skipped: 13 pref observers, the page poll
 * interval, the manager, the pane and the page canvases. Zotero's pref observer
 * list then held the session (and, after an update, the whole old add-on) for
 * good: on device, 40 old copies were alive and one more per update.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { join } from 'node:path';
import { ReaderSession } from '../../src/reader/readerSession';
import { ReaderToolbarController } from '../../src/reader/readerToolbar';
import { TranslationPane } from '../../src/ui/translationPane';

const dead = () => {
	throw new TypeError("can't access dead object");
};

function withZotero<T>(run: (log: string[], observers: Set<unknown>) => T): T {
	const previous = (globalThis as any).Zotero;
	const log: string[] = [];
	const observers = new Set<unknown>();
	(globalThis as any).Zotero = {
		Prefs: {
			get: () => undefined,
			registerObserver: (key: string) => {
				const id = Symbol(key);
				observers.add(id);
				return id;
			},
			unregisterObserver: (id: unknown) => observers.delete(id)
		},
		debug: () => {},
		logError: () => {}
	};
	try {
		return run(log, observers);
	}
	finally {
		if (previous === undefined) delete (globalThis as any).Zotero; else (globalThis as any).Zotero = previous;
	}
}

const DOM_DISPOSERS = [
	'disposeAutoExplain',
	'disposeOriginalDoubleClick',
	'disposePdfScrollIntent',
	'disposePdfEvents',
	'disposeTextLayerEvents',
	'disposeTheme',
	'disposeVisibility'
];

function deadSession(log: string[], observers: Set<unknown>) {
	const reg = (key: string) => (globalThis as any).Zotero.Prefs.registerObserver(key);
	let polls = 0;
	const pollTimer = setInterval(() => polls++, 1);
	const instance = Object.assign(Object.create(ReaderSession.prototype), {
		reader: { tabID: 'tab-1' },
		destroyed: false,
		explanationRequest: new AbortController(),
		// The reader's documents are gone: every listener removal throws.
		...Object.fromEntries(DOM_DISPOSERS.map(name => [name, () => (log.push(name), dead())])),
		autoExplainPrefObserver: reg('autoExplainSelection'),
		localOnlyPrefObserver: reg('localOnlyMode'),
		identityPrefObservers: ['provider', 'model', 'glossaryGlobal'].map(reg),
		pollTimer,
		pageRefreshTimer: setTimeout(() => log.push('page refresh fired'), 5),
		identityRestartTimer: setTimeout(() => log.push('identity restart fired'), 5),
		taskHideTimers: new Map([[1, setTimeout(() => log.push('task hide fired'), 5)]]),
		tasks: new Map([[1, {}]]),
		translatedPages: new Set([0]),
		lastPartial: {},
		ledger: { dispose: () => log.push('ledger') },
		baseBitmaps: { clear: () => log.push('bitmaps') },
		overlay: { destroy: () => (log.push('overlay'), dead()) },
		manager: { dispose: () => log.push('manager') },
		pageArchive: { close: async () => log.push('archive') },
		continuationUnits: new Map([[1, {}]]),
		pane: { destroy: () => (log.push('pane'), dead()) },
		split: { destroy: () => log.push('split') }
	});
	return { instance, polls: () => polls, pollTimer, observers };
}

test('destroy releases observers, timers, manager and views even when the documents are dead', async () => {
	await withZotero(async (log, observers) => {
		const { instance, polls, pollTimer } = deadSession(log, observers);
		assert.equal(observers.size, 5);
		assert.doesNotThrow(() => instance.destroy());
		assert.equal(observers.size, 0, 'every pref observer unregistered');
		const before = polls();
		await new Promise(r => setTimeout(r, 30));
		clearInterval(pollTimer); // in case the test fails, do not keep the process alive
		assert.equal(polls(), before, 'the poll interval is stopped');
		assert.deepEqual(log.filter(l => l.endsWith('fired')), [], 'pending timers cleared');
		for (const step of ['manager', 'archive', 'ledger', 'bitmaps', 'overlay', 'pane', 'split', ...DOM_DISPOSERS]) {
			assert.ok(log.includes(step), `${step} attempted`);
		}
		for (const name of DOM_DISPOSERS) assert.equal(instance[name], null, `${name} dropped`);
		assert.equal(instance.manager, null);
		assert.equal(instance.pane, null);
		assert.equal(instance.split, null);
		assert.equal(instance.tasks.size, 0);
		assert.equal(instance.continuationUnits.size, 0);
		assert.equal(instance.explanationRequest, null);
		assert.doesNotThrow(() => instance.destroy(), 'a second destroy is a no-op');
	});
});

test('a closed tab leaves the session map even when its teardown throws, and shutdown destroys the rest', () => {
	withZotero(() => {
		let observer: { notify: (action: string, type: string, ids: string[]) => void } | null = null;
		(globalThis as any).Zotero.Notifier = { registerObserver: (o: typeof observer) => ((observer = o), 'obs-1'), unregisterObserver: () => {} };
		(globalThis as any).Zotero.Reader = { registerEventListener: () => {}, _readers: [] };
		const controller = new ReaderToolbarController('pm@test');
		controller.init();
		const sessions = (controller as any).sessions as Map<string, { destroy(): void }>;
		const destroyed: string[] = [];
		sessions.set('a', { destroy: () => (destroyed.push('a'), dead()) });
		sessions.set('b', { destroy: () => destroyed.push('b') });
		sessions.set('c', { destroy: () => (destroyed.push('c'), dead()) });
		assert.doesNotThrow(() => observer!.notify('close', 'tab', ['a']));
		assert.equal(sessions.has('a'), false, 'the closed tab is no longer held by the map');
		assert.doesNotThrow(() => controller.dispose());
		assert.deepEqual(destroyed.sort(), ['a', 'b', 'c'], 'one failing session does not stop the others');
		assert.equal(sessions.size, 0);
	});
});

test('bootstrap loads the bundle past the script cache and drops it on shutdown', async () => {
	const loads: { url: string; options: Record<string, unknown> }[] = [];
	const scope: Record<string, any> = {
		Zotero: { debug: () => {} },
		Services: {
			scriptloader: {
				loadSubScript: (url: string, target: Record<string, unknown>) => {
					loads.push({ url, options: { target } });
					target.PaperMirrorBundle = { startup: async () => {}, shutdown: async () => {} };
				},
				loadSubScriptWithOptions: (url: string, options: { target: Record<string, unknown> }) => {
					loads.push({ url, options });
					options.target.PaperMirrorBundle = { startup: async () => {}, shutdown: async () => {} };
				}
			}
		}
	};
	vm.createContext(scope);
	vm.runInContext(readFileSync(join(process.cwd(), 'bootstrap.js'), 'utf8'), scope);
	await scope.startup.call(scope, { id: 'pm', version: '5.3.0', rootURI: 'jar:file:///pm.xpi!/' }, 1);
	assert.equal(loads.length, 1);
	assert.equal(loads[0]!.url, 'jar:file:///pm.xpi!/content/index.js');
	assert.equal(loads[0]!.options.ignoreCache, true, 'an update must not run the previous compiled bundle');
	assert.equal(loads[0]!.options.target, scope);
	await scope.shutdown.call(scope, {}, 4);
	assert.equal('PaperMirrorBundle' in scope, false, 'the reused sandbox no longer points at the old bundle');
});

test('the pane drops its main-window listeners even when the reader document is dead', () => {
	withZotero(() => {
		// The main window's document outlives the tab: anything left on it keeps the session alive.
		const mainDoc = new EventTarget();
		const added = new Set<unknown>();
		const realAdd = mainDoc.addEventListener.bind(mainDoc), realRemove = mainDoc.removeEventListener.bind(mainDoc);
		mainDoc.addEventListener = ((type: string, fn: any, o?: any) => (added.add(fn), realAdd(type, fn, o))) as any;
		mainDoc.removeEventListener = ((type: string, fn: any, o?: any) => (added.delete(fn), realRemove(type, fn, o))) as any;
		const readerDoc = { addEventListener() {}, removeEventListener: dead };
		const steps: string[] = [];
		const pane = Object.assign(Object.create(TranslationPane.prototype), {
			doc: mainDoc,
			explanationDismissDocuments: [readerDoc],
			explanationHost: { querySelector: () => null },
			barMenu: { remove: () => steps.push('menu removed') },
			barMenuDismiss: null,
			scroll: { removeEventListener: () => steps.push('scroll') },
			scrollHandler: () => {},
			disposeScrollIntent: () => (steps.push('scroll intent'), dead()),
			resizeTimer: null,
			ensureTimer: null,
			resizeObserver: { disconnect: () => steps.push('resize observer') },
			barObserver: { disconnect: () => steps.push('bar observer') },
			pump: { cancelAll: () => steps.push('pump') },
			host: { replaceChildren: () => steps.push('host cleared') },
			pages: new Map([[0, {}]]),
			dismissExplanation() {}
		});
		pane.barMenuDismiss = () => {};
		mainDoc.addEventListener('click', pane.barMenuDismiss, true);
		pane.watchExplanationOutside({ contains: () => false });
		assert.equal(added.size, 3, 'menu click + explanation pointerdown/keydown on the main document');
		assert.doesNotThrow(() => pane.destroy());
		assert.equal(added.size, 0, 'nothing left on the main window document');
		for (const s of ['menu removed', 'pump', 'scroll intent', 'scroll', 'resize observer', 'bar observer', 'host cleared']) {
			assert.ok(steps.includes(s), `${s} done`);
		}
		assert.equal(pane.pages.size, 0);
	});
});
