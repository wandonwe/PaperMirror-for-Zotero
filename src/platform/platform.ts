/**
 * TRACE 6.0 (iOS M1a) · the platform seams the shared core reaches through.
 *
 * The Zotero plugin and the iOS app each provide one Platform. The core calls
 * `platform()` instead of `Zotero.*` / `Services.*`, so the same code runs in
 * Zotero (Gecko) and in a WKWebView. The Zotero implementation (./zotero.ts)
 * is the code these modules used before, unchanged; it is the default, so the
 * plugin and its tests behave exactly as before.
 */

import type { PageSource } from '../reader/pageSource';
import type { PickerHandle } from '../export/picker';

export type { PageSource };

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
	modify(existing: E, username: string, password: string): void | Promise<void>;
	remove(existing: E): void | Promise<void>;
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

/**
 * Files (TRACE 6.0 iOS M1b): the IOUtils calls the cache, the page archive and
 * the exports make, with the same names and options. Zotero: IOUtils itself;
 * iOS: the app container through the bridge.
 */
export interface FileStore {
	exists(path: string): Promise<boolean>;
	read(path: string): Promise<Uint8Array>;
	readJSON(path: string): Promise<unknown>;
	readUTF8(path: string): Promise<string>;
	write(path: string, data: Uint8Array, options?: { mode?: 'create' | 'append' | 'overwrite'; tmpPath?: string }): Promise<number>;
	writeJSON(path: string, value: unknown, options?: { tmpPath?: string }): Promise<number>;
	writeUTF8(path: string, text: string, options?: { tmpPath?: string }): Promise<number>;
	remove(path: string, options?: { recursive?: boolean; ignoreAbsent?: boolean }): Promise<void>;
	makeDirectory(path: string, options?: { createAncestors?: boolean; ignoreExisting?: boolean }): Promise<void>;
	getChildren(path: string): Promise<string[]>;
	/** Undefined where the platform cannot stat (callers already degrade). */
	stat(path: string): Promise<{ size?: number; lastModified?: number; type?: string } | undefined>;
	/** A no-op where the platform has no POSIX permissions. */
	setPermissions(path: string, mode: number): Promise<void>;
}

/** Paths (PathUtils), plus where the app keeps its data and temporary files. */
export interface PathStore {
	join(...parts: string[]): string;
	parent(path: string): string | null;
	filename(path: string): string;
	readonly tempDir: string;
	/** Zotero: Zotero.DataDirectory.dir; iOS: the app's Application Support. */
	dataDir(): string;
}

/** Clipboard and save dialog (TRACE 6.0 iOS M1b). Errors are the caller's to catch, as before. */
export interface PlatformUI {
	copyText(text: string): void;
	/** A save dialog for `fileName`, or null when the platform cannot show one. */
	savePicker(fileName: string, title: string, win: unknown, debug?: (message: string, error: unknown) => void): PickerHandle | null;
	/** The window dialogs are parented to, or null. */
	mainWindow(): unknown;
	/** A yes / no question. undefined: no dialog can be shown here — callers treat that as no. */
	confirm(title: string, text: string, parent?: unknown): boolean | undefined;
	/** A question with two or three labelled buttons: the index picked, or undefined when no dialog can be shown. */
	choose(title: string, text: string, buttons: readonly string[], parent?: unknown): number | undefined;
	/** Shows a file in the system file manager; absent where there is none. */
	reveal?(path: string): void;
	/** Opens the plugin's settings. */
	openSettings(): void;
}

/** The reference library the reader belongs to (Zotero); absent on iOS. */
export interface LibraryStore {
	importAttachment(file: string, options: { parentItemID?: number; title?: string }): Promise<void>;
}

export interface Platform {
	id: 'zotero' | 'ios' | 'test';
	prefs: PrefStore;
	log: LogSink;
	secrets: SecretBackend | null;
	ui: PlatformUI;
	library?: LibraryStore;
	files: FileStore;
	paths: PathStore;
	/**
	 * Absent in Zotero: textExtractor and pdfOverlay then use zoteroReaderAdapter,
	 * which they import (the adapter imports the logger, so the Zotero platform
	 * importing it would be a cycle). The iOS app supplies its PDF.js pages.
	 */
	reader?: PageSource;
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
