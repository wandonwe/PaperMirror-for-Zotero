/**
 * TRACE 6.0 (iOS M1a) · the platform seams the shared core reaches through.
 *
 * The Zotero plugin and the iOS app each provide one Platform. The core calls
 * `platform()` instead of `Zotero.*` / `Services.*`, so the same code runs in
 * Zotero (Gecko) and in a WKWebView. The Zotero implementation (./zotero.ts)
 * is the code these modules used before, unchanged; it is the default, so the
 * plugin and its tests behave exactly as before.
 */

/** Preferences under the plugin's namespace; full keys (`bilingualReader.<key>`). */
export interface PrefStore {
	get(fullKey: string): unknown;
	set(fullKey: string, value: unknown): void;
	clear(fullKey: string): void;
	observe(fullKey: string, handler: (value: unknown) => void): symbol | string;
	unobserve(id: symbol | string): void;
}

/** Where sanitized log lines go. Must never throw. */
export interface LogSink {
	error(line: string): void;
	/** level: 2 warn, 5 debug (Zotero.debug's levels). */
	debug(line: string, level: number): void;
}

/** A saved credential, as the platform store returns it. */
export interface SecretEntry {
	username?: string;
	password?: string;
}

/**
 * The platform credential store (Zotero: Mozilla Login Manager; iOS: the
 * Keychain). Operations mirror the Login Manager's so the plugin's behaviour
 * stays exactly as it was; the caller adds the lookup timeout and the cache.
 */
export interface SecretBackend<E extends SecretEntry = SecretEntry> {
	/** Every entry this app saved. May hang (a locked store): the caller times out. */
	search(): Promise<E[]>;
	add(username: string, password: string): Promise<void>;
	modify(existing: E, username: string, password: string): void;
	remove(existing: E): void;
}

/** One HTTP exchange. Status 0 means the request never completed. */
export interface HttpResult {
	status: number;
	text: string;
	finalURL?: string;
	retryAfter?: string | null;
}

/**
 * A native HTTP transport (iOS: URLSession through the app's bridge, which a
 * WKWebView needs because its own requests are cross-origin). Absent in Zotero,
 * where Zotero.HTTP and XMLHttpRequest stay the transports.
 */
export interface HttpTransport {
	request(
		method: 'GET' | 'POST',
		url: string,
		init: { headers: Record<string, string>; body: string | null; timeoutMs: number; signal?: AbortSignal }
	): Promise<HttpResult>;
}

export interface Platform {
	id: 'zotero' | 'ios' | 'test';
	prefs: PrefStore;
	log: LogSink;
	secrets: SecretBackend | null;
	http?: HttpTransport;
}

let current: Platform | null = null;
let fallback: (() => Platform) | null = null;

/** The running platform. Defaults to Zotero's (set by ./index.ts), as before M1a. */
export function platform(): Platform {
	return current ?? (current = fallback!());
}

/** Set once by the app entry point (the iOS bundle); tests may set and reset it. */
export function setPlatform(p: Platform | null): void {
	current = p;
}

/** @internal ./index.ts registers the Zotero platform as the default. */
export function setDefaultPlatform(make: () => Platform): void {
	fallback = make;
}
