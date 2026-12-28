/**
 * What the plugin's own modules need beyond the engine's Platform
 * (trace-pdf/host/platform): dialogs, the library, and the reader's pages.
 * ./zotero.ts implements all of it; ./index.ts makes it the default.
 */
import type { Platform as EnginePlatform, PrefStore as EnginePrefs } from 'trace-pdf/host/platform';
import type { PickerHandle } from '../export/picker';
import type { PageSource } from '../reader/pageSource';

export type { PageSource };

export interface PrefStore extends EnginePrefs {
	observe(key: string, handler: (value: unknown) => void): symbol | string;
	unobserve(id: symbol | string): void;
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

export interface Platform extends EnginePlatform {
	prefs: PrefStore;
	ui: PlatformUI;
	library?: LibraryStore;
	/** Tests may supply pages; in Zotero the reader adapter is used. */
	reader?: PageSource;
}
