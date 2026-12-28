/**
 * TRACE 6.0 (iOS M1a) · the Zotero (Gecko) platform: the calls utils/prefs,
 * utils/logger and security/credentialStore made directly before, moved here
 * unchanged. Only this file and the other Zotero-only modules may name
 * Zotero.* / Services.* / Components.*.
 */
import type { HttpTransport, SecretBackend, SecretEntry } from 'trace-pdf/host/platform';
import type { Platform } from './platform';
import { MODE_SAVE, pickerPath, RETURN_OK, RETURN_REPLACE, type PickerHandle } from '../export/picker';

const ORIGIN = 'chrome://zotero-bilingual-reader';
const REALM = 'PaperMirror API key';

function loginInfoContract(): any {
	return Components.classes['@mozilla.org/login-manager/loginInfo;1'].createInstance(Components.interfaces.nsILoginInfo);
}

const loginManager: SecretBackend<SecretEntry & Record<string, unknown>> = {
	search: () => Services.logins.searchLoginsAsync({ origin: ORIGIN, httpRealm: REALM }),
	add: async (username, password) => {
		const login = loginInfoContract();
		login.init(ORIGIN, null, REALM, username, password, '', '');
		await Services.logins.addLoginAsync(login);
	},
	// Zotero 11 (Firefox 153) has only the Async forms; Zotero 9 may have only the others.
	modify: async (existing, username, password) => {
		const updated = loginInfoContract();
		updated.init(ORIGIN, null, REALM, username, password, '', '');
		if (typeof Services.logins.modifyLoginAsync === 'function') await Services.logins.modifyLoginAsync(existing, updated);
		else Services.logins.modifyLogin!(existing, updated);
	},
	remove: async existing => {
		if (typeof Services.logins.removeLoginAsync === 'function') await Services.logins.removeLoginAsync(existing);
		else Services.logins.removeLogin!(existing);
	}
};

/**
 * 拉起保存对话框的三级尝试 (2.8.8 真机修正)。
 *
 * 2.8.8 首版只走裸 `nsIFilePicker.init(window, …)`,在真机上直接落到了"无法打开
 * 保存对话框"的回落分支 —— **Firefox 111+ 起 `init()` 的第一个参数是
 * BrowsingContext,不是 window**,传错就抛。Zotero 7 自带的 `FilePicker` 包装
 * 正是为了抹平这件事,所以把它放在第一位:
 *
 *   1. `chrome://zotero/content/modules/filePicker.mjs` 的 `FilePicker`
 *      (`show()` 返回 Promise;`file` 直接就是路径字符串);
 *   2. 裸 `nsIFilePicker` + **BrowsingContext**;
 *   3. 裸 `nsIFilePicker` + window(更老的 Zotero)。
 *
 * 三条都不成才回落到"询问备用目录" —— 那条分支仍然保留,平台再变也不会变成
 * "默默写到某个地方"。
 */
function zoteroSavePicker(fileName: string, title: string, win: unknown, debug: (message: string, error: unknown) => void = () => {}): PickerHandle | null {
	const zoteroPicker = ((): PickerHandle | null => {
		try {
			const mod = (ChromeUtils as unknown as { importESModule(url: string): Record<string, unknown> }).importESModule(
				'chrome://zotero/content/modules/filePicker.mjs'
			);
			const Ctor = mod.FilePicker as
				(new() => {
					init(win: unknown, title: string, mode: number): void;
					appendFilter(title: string, filter: string): void;
					defaultString: string;
					show(): Promise<number>;
					file: unknown;
					modeSave?: number;
					returnOK?: number;
					returnReplace?: number;
				}) |
				undefined;
			if (!Ctor) {
				return null;
			}
			const fp = new Ctor();
			fp.init(win, title, fp.modeSave ?? MODE_SAVE);
			fp.appendFilter('JSON Lines', '*.jsonl');
			fp.defaultString = fileName;
			return {
				// 判"成功"而不是判"取消": 常量取不到时(包装没暴露 returnCancel
				// 就是这种情况)未知取值会被当成 ok,于是取消也走进了后面的读路径,
				// 而那一步一抛就被算成"没有对话框" —— 2.8.9 真机上的原样。
				show: async () => {
					const result = await fp.show();
					return result === (fp.returnOK ?? RETURN_OK) || result === (fp.returnReplace ?? RETURN_REPLACE) ? 'ok' : 'cancel';
				},
				path: () => pickerPath(fp.file)
			};
		}
		catch (e) {
			debug('Zotero FilePicker unavailable', e);
			return null;
		}
	})();
	if (zoteroPicker) {
		return zoteroPicker;
	}

	const raw = Components.classes['@mozilla.org/filepicker;1']?.createInstance(Components.interfaces.nsIFilePicker) as {
		init(parent: unknown, title: string, mode: number): void;
		appendFilter(title: string, filter: string): void;
		defaultString: string;
		open(cb: (result: number) => void): void;
		file: unknown;
		modeSave?: number;
		returnOK?: number;
		returnReplace?: number;
	} | undefined;
	if (!raw) {
		return null;
	}
	// Firefox 111+ 要 BrowsingContext;更老的要 window。两个都试,谁不抛用谁。
	const parents = [(win as { browsingContext?: unknown } | null)?.browsingContext, win].filter(p => p !== undefined && p !== null);
	let initialised = false;
	for (const parent of parents) {
		try {
			raw.init(parent, title, raw.modeSave ?? MODE_SAVE);
			initialised = true;
			break;
		}
		catch (e) {
			debug('nsIFilePicker.init rejected this parent', e);
		}
	}
	if (!initialised) {
		return null;
	}
	raw.appendFilter('JSON Lines', '*.jsonl');
	raw.defaultString = fileName;
	return {
		show: async () => {
			const result = await new Promise<number>(resolve => raw.open(resolve));
			return result === (raw.returnOK ?? RETURN_OK) || result === (raw.returnReplace ?? RETURN_REPLACE) ? 'ok' : 'cancel';
		},
		path: () => pickerPath(raw.file)
	};
}

interface PromptService {
	confirm?(parent: unknown, title: string, text: string): boolean;
	confirmEx?(
		parent: unknown,
		title: string,
		text: string,
		flags: number,
		b0: string | null,
		b1: string | null,
		b2: string | null,
		check: string | null,
		state: { value: boolean }
	): number;
}

/** Zotero's main window, read when asked; null when there is none. */
function mainWin(): unknown {
	return typeof Zotero === 'undefined' ? null : (Zotero as unknown as { getMainWindow?(): unknown }).getMainWindow?.() ?? null;
}

/** Services.prompt, read when asked (tests swap it in and out). */
function promptService(): PromptService | undefined {
	return typeof Services === 'undefined' ? undefined : (Services as unknown as { prompt?: PromptService }).prompt;
}

/** Every preference lives under extensions.zotero.bilingualReader.*; the engine and the plugin use the bare key. */
const NS = 'bilingualReader.';

interface ZoteroHTTP {
	request(
		method: string,
		url: string,
		options: Record<string, unknown>
	): Promise<{ status: number; responseText?: string; response?: unknown; responseURL?: string; getResponseHeader?(name: string): string | null }>;
}

/** Zotero.HTTP, read when asked; undefined outside Zotero (the engine then uses XMLHttpRequest). */
function zoteroHTTP(): ZoteroHTTP | undefined {
	const http = (globalThis as { Zotero?: { HTTP?: ZoteroHTTP } }).Zotero?.HTTP;
	return typeof http?.request === 'function' ? http : undefined;
}

const transport: HttpTransport = {
	async request(method, url, { headers, body, timeoutMs, signal }) {
		let xhr: { abort?: () => void } | null = null;
		const abort = (): void => {
			try {
				xhr?.abort?.();
			}
			catch { /* already gone */ }
		};
		signal?.addEventListener('abort', abort, { once: true });
		try {
			const r = await zoteroHTTP()!.request(method, url, {
				headers,
				body: body ?? undefined,
				timeout: timeoutMs,
				responseType: 'text',
				// Status codes are mapped by the engine, not thrown by Zotero.
				successCodes: false,
				// PRIVACY: request bodies (paper text) never reach Zotero's debug log.
				logBodyLength: 0,
				noCache: true,
				requestObserver: (x: { abort?: () => void }) => {
					xhr = x;
					if (signal?.aborted) abort();
				}
			});
			let retryAfter: string | null = null;
			try {
				retryAfter = r.getResponseHeader?.('Retry-After') ?? null;
			}
			catch { /* header access can throw across compartments */ }
			return {
				status: r.status,
				text: typeof r.responseText === 'string' ? r.responseText : String(r.response ?? ''),
				finalURL: typeof r.responseURL === 'string' ? r.responseURL : undefined,
				retryAfter
			};
		}
		finally {
			signal?.removeEventListener('abort', abort);
		}
	}
};

export function zoteroPlatform(): Platform {
	return {
		id: 'zotero',
		name: 'PaperMirror',
		get http() {
			return zoteroHTTP() ? transport : undefined;
		},
		prefs: {
			get: key => Zotero.Prefs.get(NS + key),
			set: (key, value) => Zotero.Prefs.set(NS + key, value as never),
			clear: key => Zotero.Prefs.clear(NS + key),
			observe: (key, handler) => Zotero.Prefs.registerObserver(NS + key, handler),
			unobserve: id => Zotero.Prefs.unregisterObserver(id)
		},
		log: {
			error: line => {
				if (typeof Zotero !== 'undefined') Zotero.logError(line);
			},
			debug: (line, level) => {
				if (typeof Zotero !== 'undefined') Zotero.debug(line, level);
			}
		},
		secrets: loginManager,
		ui: {
			copyText: text => Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(text),
			savePicker: zoteroSavePicker,
			mainWindow: () => mainWin(),
			confirm: (title, text, parent) => {
				const prompt = promptService();
				if (!prompt?.confirm) return undefined;
				try {
					return prompt.confirm(parent === undefined ? mainWin() : parent, title, text) === true;
				}
				catch {
					return false;
				}
			},
			choose: (title, text, buttons, parent) => {
				const prompt = promptService();
				const win = parent === undefined ? mainWin() : parent;
				const last = buttons.length - 1;
				try {
					if (prompt?.confirmEx) {
						// BUTTON_TITLE_IS_STRING (127) in each button's position: << 0 / 8 / 16.
						const IS_STRING = 127;
						const flags = buttons.reduce((f, _b, i) => f | (IS_STRING << (8 * i)), 0);
						return prompt.confirmEx(win, title, text, flags, buttons[0] ?? null, buttons[1] ?? null, buttons[2] ?? null, null, { value: false });
					}
					if (prompt?.confirm) return prompt.confirm(win, title, text) ? 0 : last;
				}
				catch {
					return last;
				}
				return undefined;
			},
			// Read when asked: `Zotero.File.reveal` is not always there, and then there is no reveal.
			get reveal() {
				const file = typeof Zotero === 'undefined' ? undefined : (Zotero as unknown as { File?: { reveal?(path: string): void } }).File;
				return typeof file?.reveal === 'function' ? (path: string) => file.reveal!(path) : undefined;
			},
			openSettings: () =>
				(Zotero as unknown as { Utilities: { Internal: { openPreferences?: (pane: string) => void } } }).Utilities.Internal.openPreferences?.(
					'papermirror-prefpane'
				)
		},
		library: {
			importAttachment: async (file, options) => {
				await (Zotero as unknown as {
					Attachments: { importFromFile(options: { file: string; parentItemID?: number; title?: string }): Promise<unknown> };
				}).Attachments.importFromFile({ file, ...options });
			}
		},
		// Each call reads IOUtils / PathUtils when it runs, as the modules did (tests swap in fakes).
		files: {
			exists: path => IOUtils.exists(path),
			read: path => IOUtils.read(path),
			readJSON: path => IOUtils.readJSON(path),
			readUTF8: path => IOUtils.readUTF8(path),
			write: (path, data, options) => IOUtils.write(path, data, options),
			writeJSON: (path, value, options) => IOUtils.writeJSON(path, value, options),
			writeUTF8: (path, text, options) => IOUtils.writeUTF8(path, text, options),
			remove: (path, options) => IOUtils.remove(path, options),
			makeDirectory: (path, options) => IOUtils.makeDirectory(path, options),
			getChildren: path => IOUtils.getChildren(path),
			stat: async path => (IOUtils as unknown as { stat?(p: string): Promise<{ size?: number; lastModified?: number; type?: string }> }).stat?.(path),
			setPermissions: async (path, mode) => {
				await (IOUtils as unknown as { setPermissions?(p: string, m: number): Promise<void> }).setPermissions?.(path, mode);
			}
		},
		paths: {
			join: (...parts) => PathUtils.join(...parts),
			parent: path => PathUtils.parent(path),
			filename: path => PathUtils.filename(path),
			get tempDir() {
				return (PathUtils as unknown as { tempDir: string }).tempDir;
			},
			dataDir: () => Zotero.DataDirectory.dir
		}
	};
}
