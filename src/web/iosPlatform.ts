/**
 * TRACE 6.0 (iOS M3a): the Platform of the iOS app, on the page's side. Every
 * capability goes to the app through one bridge with replies
 * (window.webkit.messageHandlers.pmNative.postMessage → Promise; Swift:
 * ios/PaperMirror/NativeBridge.swift):
 *   prefs   UserDefaults. The core reads prefs synchronously, so the app
 *           injects them at load (window.__pmBoot.prefs); writes update that
 *           copy at once and are sent on.
 *   secrets the Keychain (API keys never sit in prefs or files).
 *   http    URLSession: requests from the page to an API are cross-origin.
 *   files   the app container's Application Support/PaperMirror (paths are
 *           relative to it; the app refuses anything outside).
 *   ui      clipboard; no modal dialogs (confirm/choose answer "cannot ask").
 */
import type { FileStore, HttpTransport, LogSink, PathStore, Platform, PlatformUI, PrefStore, SecretBackend, SecretEntry } from '../platform';

export interface Boot {
	prefs: Record<string, unknown>;
	/** Absolute path of the app's data folder (Application Support/PaperMirror). */
	dataDir: string;
	tempDir: string;
	/** M4b: the language the app runs in (zh-Hans, zh-Hant, en). */
	locale?: string;
}

type Native = { postMessage(message: unknown): Promise<unknown> };

function native(): Native {
	const h = (globalThis as unknown as { webkit?: { messageHandlers?: { pmNative?: Native } } }).webkit?.messageHandlers?.pmNative;
	if (!h) throw new Error('PaperMirror iOS: no native bridge');
	return h;
}

/** One request to the app; its reply, or the app's error as a thrown Error. */
export async function call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
	const reply = (await native().postMessage({ op, ...args })) as { ok: boolean; value?: T; error?: string };
	if (!reply || !reply.ok) throw new Error(reply?.error ?? `${op} failed`);
	return reply.value as T;
}

const toBase64 = (data: Uint8Array): string => {
	let s = '';
	for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
	return btoa(s);
};
const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

export function iosPlatform(boot: Boot): Platform {
	const values = new Map(Object.entries(boot.prefs));
	const observers = new Map<symbol, { key: string; handler: (value: unknown) => void }>();
	const changed = (key: string, value: unknown): void => {
		for (const o of observers.values()) if (o.key === key) o.handler(value);
	};
	const prefs: PrefStore = {
		get: key => values.get(key),
		set: (key, value) => {
			values.set(key, value);
			void call('prefs.set', { key, value }).catch(() => {});
			changed(key, value);
		},
		clear: key => {
			values.delete(key);
			void call('prefs.clear', { key }).catch(() => {});
			changed(key, undefined);
		},
		observe: (key, handler) => {
			const id = Symbol(key);
			observers.set(id, { key, handler });
			return id;
		},
		unobserve: id => void observers.delete(id as symbol)
	};
	const log: LogSink = {
		error: line => void call('log', { level: 'error', line }).catch(() => console.error(line)),
		debug: (line, level) => void call('log', { level: 'debug', line, verbosity: level }).catch(() => {})
	};
	const secrets: SecretBackend = {
		search: () => call<SecretEntry[]>('secrets.search'),
		add: (username, password) => call('secrets.add', { username, password }).then(() => {}),
		modify: (existing, username, password) => void call('secrets.modify', { old: existing.username, username, password }).catch(() => {}),
		remove: existing => void call('secrets.remove', { username: existing.username }).catch(() => {})
	};
	let nextRequest = 1;
	const http: HttpTransport = {
		async request(method, url, init) {
			const id = nextRequest++;
			const onAbort = (): void => void call('http.cancel', { id }).catch(() => {});
			init.signal?.addEventListener('abort', onAbort, { once: true });
			try {
				return await call('http.request', { id, method, url, headers: init.headers, body: init.body, timeoutMs: init.timeoutMs });
			}
			finally {
				init.signal?.removeEventListener('abort', onAbort);
			}
		}
	};
	const files: FileStore = {
		exists: path => call<boolean>('fs.exists', { path }),
		read: async path => fromBase64(await call<string>('fs.read', { path })),
		readJSON: async path => JSON.parse(await call<string>('fs.readText', { path })),
		readUTF8: path => call<string>('fs.readText', { path }),
		write: (path, data, options) => call<number>('fs.write', { path, base64: toBase64(data), mode: options?.mode ?? 'overwrite' }),
		writeJSON: (path, value) => call<number>('fs.writeText', { path, text: JSON.stringify(value) }),
		writeUTF8: (path, text) => call<number>('fs.writeText', { path, text }),
		remove: (path, options) => call('fs.remove', { path, recursive: !!options?.recursive, ignoreAbsent: options?.ignoreAbsent !== false }).then(() => {}),
		makeDirectory: path => call('fs.mkdir', { path }).then(() => {}),
		getChildren: path => call<string[]>('fs.children', { path }),
		stat: path => call<{ size?: number; lastModified?: number; type?: string } | undefined>('fs.stat', { path }),
		// The app container is private to the app; nothing to tighten.
		setPermissions: async () => {}
	};
	const paths: PathStore = {
		join: (...parts) => parts.filter(Boolean).join('/').replace(/\/{2,}/g, '/'),
		parent: path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) || '/' : null),
		filename: path => path.slice(path.lastIndexOf('/') + 1),
		tempDir: boot.tempDir,
		dataDir: () => boot.dataDir
	};
	const ui: PlatformUI = {
		copyText: text => void call('ui.copy', { text }).catch(() => {}),
		savePicker: () => null,
		mainWindow: () => null,
		confirm: () => undefined,
		choose: () => undefined,
		openSettings: () => void call('ui.openSettings').catch(() => {})
	};
	return { id: 'ios', prefs, log, secrets, http, files, paths, ui };
}
