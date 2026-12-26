/* global Zotero, Services, ChromeUtils, IOUtils, setTimeout */
// 5.7.0: drives PaperMirror in a real Zotero (CI, a throw-away profile): keys, a paper translated side by side
// and on the page, a reader window, the settings, turning the add-on off and on, removing it.
// Never installed by users. Run by scripts/zotero/smoke/run.sh; results go to $PM_SMOKE_OUT/result.json.
const PM = 'zotero-bilingual-reader@local', PREF = 'extensions.zotero.bilingualReader.';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const env = name => Services.env.get(name);
const result = { steps: {}, console: [] };
const save = () => IOUtils.writeUTF8(env('PM_SMOKE_OUT') + '/result.json', JSON.stringify(result, null, 1));

async function until(what, test, seconds = 40) {
	for (let i = 0; i < seconds * 4; i++) {
		const value = await test();
		if (value) return value;
		await sleep(250);
	}
	throw new Error('timed out: ' + what);
}
async function step(name, run) {
	try {
		result.steps[name] = { ok: true, value: await run() };
	}
	catch (e) {
		result.steps[name] = { ok: false, error: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 500) };
	}
	await save();
	Zotero.debug('[pm-smoke] ' + name + ' ' + JSON.stringify(result.steps[name]).slice(0, 400));
}
/** The shell takes the screenshot: it watches for this file and removes it. */
async function shot(name) {
	const file = env('PM_SMOKE_OUT') + '/shot-request';
	await sleep(800);
	await IOUtils.writeUTF8(file, name);
	for (let i = 0; i < 40 && await IOUtils.exists(file); i++) await sleep(250);
}
const saved = async () => (await Services.logins.searchLoginsAsync({ origin: 'chrome://zotero-bilingual-reader' })).map(l => [l.username, l.password]);
const expect = (ok, what) => {
	if (!ok) throw new Error(what);
};

async function run() {
	await Zotero.initializationPromise;
	await Zotero.uiReadyPromise;
	// The library is still loading then; an import at that moment never came back on Zotero 10.
	await sleep(6000);
	Zotero.getMainWindow().maximize();
	const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
	result.zotero = Zotero.version;
	result.platform = Services.appinfo.platformVersion;
	const api = () => Zotero.PaperMirror;
	const prefs = (key, value) => Zotero.Prefs.set(PREF + key, value, true);
	let item, reader;

	await step('loaded', async () => {
		await until('PaperMirror', () => api(), 30);
		const addon = await AddonManager.getAddonByID(PM);
		expect(addon.isActive && addon.isCompatible, 'not active or not compatible');
		return api().version;
	});
	await step('keys', async () => {
		const out = {};
		out.add = await api().setApiKey('openai', 'one');
		out.modify = await api().setApiKey('openai', 'two');
		out.kept = await saved();
		out.read = await api().getApiKey('openai');
		out.fallback = Zotero.Prefs.get(PREF + 'apiKeyFallback', true) || '';
		out.remove = await api().setApiKey('openai', '');
		out.left = await saved();
		result.keys = out;
		expect(out.add === 'secure' && out.modify === 'secure' && out.read === 'two' && !out.fallback, 'a key was not kept in the password store');
		expect(out.kept.length === 1 && out.kept[0][1] === 'two', 'the changed key was not saved');
		expect(out.remove === 'removed' && out.left.length === 0, 'the key was not removed');
		return out;
	});
	await step('open', async () => {
		prefs('provider', 'ollama');
		prefs('providerProfiles', JSON.stringify({ ollama: { apiBaseUrl: env('PM_SMOKE_MOCK'), model: 'mock' } }));
		prefs('privacyNoticeAccepted', true);
		prefs('sourceLanguage', 'en');
		prefs('targetLanguage', 'zh-CN');
		item = await Zotero.Attachments.importFromFile({ file: env('PM_SMOKE_PDF') });
		reader = await Zotero.Reader.open(item.id);
		await reader._initPromise;
		await until('the switch in the toolbar', () => reader._iframeWindow?.document.querySelector('.pm-compare-wrap'));
		await sleep(2000);
		return { tab: reader.tabID };
	});
	const blocks = r => [...(r._tabContainer?.querySelectorAll('.pm-repage-block') ?? [])];
	const translated = list => list.filter(b => /[\u4e00-\u9fff]/.test(b.textContent)).length;
	await step('split', async () => {
		await api().setMode('split');
		await until('a translated page', () => translated(blocks(reader)) >= 5, 90);
		await sleep(3000);
		await shot('split');
		return { blocks: blocks(reader).length, translated: translated(blocks(reader)) };
	});
	await step('extraction', () => api().diagnoseExtraction());
	await step('overlay', async () => {
		await api().setMode('overlay');
		const doc = () => reader._internalReader._primaryView._iframeWindow.document;
		await until('translated text on the page', () => translated([...doc().querySelectorAll('.pm-overlay-block, .pm-repage-block, [data-pm-block], [class*="pm-"]')]) >= 5, 60);
		await sleep(1500);
		await shot('overlay');
		return api().verifyOverlay();
	});
	await step('original', async () => {
		await api().setMode('original');
		await sleep(1000);
		return true;
	});
	// Zotero 11: several main windows, and a tab moves into another one with its document: the same reader under a
	// new tab ID. (Reader windows of Zotero 9 and 10 have no translation, by design.)
	if (typeof Zotero.getMainWindow().Zotero_Tabs.moveToWindow === 'function') {
		const first = reader._window;
		let second;
		await step('second window', async () => {
			Zotero.openMainWindow();
			second = await until('a second window', () => Zotero.getMainWindows().find(w => w !== first && w.Zotero_Tabs && w.ZoteroPane));
			await sleep(5000);
			const other = await Zotero.Reader.open(item.id, null, { window: second, allowDuplicate: true });
			await other._initPromise;
			await until('the switch in the second window', () => other._iframeWindow?.document.querySelector('.pm-compare-wrap'));
			second.focus();
			await sleep(1500);
			await api().setMode('split');
			await until('a translated page in the second window', () => translated(blocks(other)) >= 5);
			await sleep(2500);
			await shot('second');
			return { windows: Zotero.getMainWindows().length, own: other._window === second, blocks: blocks(other).length };
		});
		await step('move', async () => {
			first.focus();
			await sleep(1000);
			await api().setMode('split');
			await until('a translated page before', () => translated(blocks(reader)) >= 5);
			const id = reader.tabID;
			await first.Zotero_Tabs.moveToWindow(id, second);
			await sleep(3000);
			expect(reader.tabID !== id && reader._window === second, 'the tab did not move');
			// The translation comes along by itself, and closing it brings the switch back.
			await until('a translated page after', () => translated(blocks(reader)) >= 5);
			await sleep(4000);
			await shot('moved');
			second.focus();
			await sleep(800);
			await api().setMode('original');
			await sleep(1000);
			const shown = reader._iframeWindow.document.querySelector('.pm-compare-wrap')?.getBoundingClientRect().width;
			await shot('moved-original');
			expect(shown > 0, 'no switch after the move');
			return { sessions: (await api().diagnose()).match(/Active bilingual sessions: (\d+)/)?.[1], shown };
		});
		await step('close the second window', async () => {
			second.close();
			await sleep(2500);
			return { windows: Zotero.getMainWindows().length, sessions: (await api().diagnose()).match(/Active bilingual sessions: (\d+)/)?.[1] };
		});
	}
	await step('settings', async () => {
		const win = Zotero.Utilities.Internal.openPreferences('papermirror-prefpane') || Services.wm.getMostRecentWindow('zotero:pref');
		await until('the settings', () => Services.wm.getMostRecentWindow('zotero:pref')?.document.getElementById('papermirror-provider'));
		const doc = (win && win.document ? win : Services.wm.getMostRecentWindow('zotero:pref')).document;
		await sleep(2500);
		await shot('settings');
		// Another service: its key is asked for, typed and kept.
		const list = doc.getElementById('papermirror-provider'), key = doc.getElementById('papermirror-apikey');
		list.value = 'openai';
		list.dispatchEvent(new doc.defaultView.Event('command', { bubbles: true }));
		await sleep(1500);
		key.value = 'typed';
		key.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
		await sleep(1500);
		await shot('settings-openai');
		const kept = await saved(), status = doc.getElementById('papermirror-apikey-status').getAttribute('value');
		const models = doc.querySelectorAll('#papermirror-model menuitem, #papermirror-model-select menuitem').length;
		doc.defaultView.close();
		expect(kept.some(k => k[0] === 'openai' && k[1] === 'typed'), 'the typed key was not kept: ' + status);
		return { provider: Zotero.Prefs.get(PREF + 'provider', true), status, models };
	});
	await step('problems', () => api().lastErrors());
	await step('off and on', async () => {
		const addon = await AddonManager.getAddonByID(PM);
		await addon.disable();
		await sleep(1500);
		expect(!api(), 'still there after it was turned off');
		await addon.enable();
		await until('PaperMirror again', () => api(), 20);
		return api().version;
	});
	await step('remove', async () => {
		const addon = await AddonManager.getAddonByID(PM);
		await addon.uninstall();
		await sleep(3000);
		const left = await saved(), prefsLeft = Services.prefs.getBranch(PREF).getChildList('').filter(k => Services.prefs.getBranch(PREF).prefHasUserValue(k));
		expect(left.length === 0, 'keys left after it was removed: ' + left.length);
		return { prefsLeft };
	});
	for (const m of Services.console.getMessageArray()) {
		const text = String(m.message || m);
		if (/zotero-bilingual-reader|PaperMirror|papermirror/i.test(text) && !/pm-smoke/.test(text)) result.console.push(text.slice(0, 400));
	}
	result.console = [...new Set(result.console)].slice(0, 40);
	result.ok = Object.values(result.steps).every(s => s.ok);
	result.done = true;
	await save();
	Services.startup.quit(Services.startup.eForceQuit);
}

function install() {}
function startup() {
	setTimeout(() => void run().catch(async (e) => {
		result.fatal = String(e) + '\n' + (e.stack || '');
		result.done = true;
		await save();
	}), 0);
}
function shutdown() {}
function uninstall() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
