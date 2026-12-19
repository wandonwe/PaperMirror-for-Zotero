/**
 * TRACE 6.0 (iOS M1b) · the shared core reaches Zotero / Gecko only through
 * src/platform. Only the files below may name Zotero.*, Services.*, IOUtils.*,
 * PathUtils.*, Components.*, ChromeUtils.*, Zotero_Tabs or wrappedJSObject.
 * They are the Zotero app layer, the Zotero reader's page source, and the
 * session (until M1c); nothing may be added without a reason.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ZOTERO_ONLY = new Set([
	// The Zotero platform itself.
	'src/platform/zotero.ts',
	'src/types/zotero.d.ts',
	// The Zotero app layer: plugin entry, windows, preferences pane, notes, toolbar.
	'src/index.ts',
	'src/lifecycle/startup.ts',
	'src/lifecycle/windowManager.ts',
	'src/preferences/preferences.ts',
	'src/notes/noteService.ts',
	'src/reader/readerToolbar.ts',
	// The Zotero reader's page source (the core reaches it as a PageSource; iOS brings its own).
	'src/reader/zoteroReaderAdapter.ts',
	// Not moved yet (M1c): the session still asks Zotero for the main window and data directory.
	'src/reader/readerSession.ts'
]);

// Any bare reference to the globals, also through a cast: `(Zotero as unknown as { … }).getMainWindow()`.
// Guarded probes such as `(globalThis as …).Zotero?.HTTP` (and their type keys) are left out: they fall back when absent.
const GLOBALS = /(?<![.\w$])(?<![{,;]\s*)(?:Zotero|Services|IOUtils|PathUtils|Components|ChromeUtils|Zotero_Tabs)\b|\bwrappedJSObject\b/;

function files(dir: string): string[] {
	return readdirSync(dir).flatMap(name => {
		const p = join(dir, name);
		return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
	});
}

/** Code only: drop comments and string literals before looking. */
function code(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
}

test('only the Zotero layer names Zotero / Gecko globals', () => {
	const root = process.cwd();
	const offenders = files(join(root, 'src')).map(p => relative(root, p).split('\\').join('/')).filter(p =>
		!ZOTERO_ONLY.has(p) && GLOBALS.test(code(readFileSync(join(root, p), 'utf8')))
	);
	assert.deepEqual(offenders, [], 'reach the platform through src/platform instead');
});

test('every entry on the list still needs to be there', () => {
	const root = process.cwd();
	const stale = [...ZOTERO_ONLY].filter(p => !GLOBALS.test(code(readFileSync(join(root, p), 'utf8'))));
	assert.deepEqual(stale, [], 'remove these from ZOTERO_ONLY');
});
