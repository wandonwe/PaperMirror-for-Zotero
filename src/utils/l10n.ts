/**
 * Fluent localization helper with hard fallbacks. Plugin FTL files in
 * locale/<locale>/papermirror.ftl are auto-registered by Zotero's plugin
 * loader; we read them through a sync Localization instance.
 */

import { setMessages } from 'trace-pdf/host/messages';
import enUS from '../../locale/en-US/papermirror.ftl';

declare const Localization: new(resourceIds: string[], sync?: boolean) => { formatValueSync(id: string, args?: Record<string, unknown>): string | null };

let l10n: InstanceType<typeof Localization> | null = null;

/**
 * English fallbacks, parsed at build time from locale/en-US/papermirror.ftl —
 * used only when Fluent is unavailable. One source for every string, and never
 * a mix of languages (5.2.1: the old hand-written table was half bilingual).
 */
let FALLBACKS: Record<string, string> = parseFtlValues(enUS);

/**
 * Outside Zotero (no Fluent; TRACE 6.0 iOS): use this FTL's messages, English
 * for any it lacks. Zotero never calls it.
 */
export function useStrings(ftl: string): void {
	FALLBACKS = { ...parseFtlValues(enUS), ...parseFtlValues(ftl) };
}

/** Plain `key = value` messages of an FTL file (attributes and terms are skipped). */
export function parseFtlValues(ftl: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of ftl.split('\n')) {
		const m = /^([a-z][\w-]*) = (.*)$/.exec(line);
		if (m) out[m[1]!] = m[2]!.replace(/\{\s*""\s*\}/g, '');
	}
	return out;
}

/** Substitute `{ $name }` placeables, as Fluent would, for the fallback path. */
function format(template: string, args?: Record<string, unknown>): string {
	return template.replace(/\{\s*\$(\w+)\s*\}/g, (all, name: string) => (args && name in args ? String(args[name]) : all));
}

export function initL10n(): void {
	try {
		l10n = new Localization(['papermirror.ftl'], true);
	}
	catch {
		l10n = null;
	}
}

export function disposeL10n(): void {
	l10n = null;
}

export function getString(id: string, args?: Record<string, unknown>): string {
	try {
		// Fluent wraps placeables in bidi isolation marks (U+2068/U+2069); none of
		// our strings mix directions, and the marks would leak into saved notes
		// and copied text.
		const value = l10n?.formatValueSync(id, args)?.replace(/[\u2068\u2069]/g, '');
		if (value) {
			return value;
		}
	}
	catch {
		// fall through to fallback
	}
	const fallback = FALLBACKS[id];
	return fallback === undefined ? id : format(fallback, args);
}

// The engine's few sentences come from the same FTL files, under papermirror-<id>.
setMessages((id, args) => {
	const key = `papermirror-${id}`, text = getString(key, args);
	return text === key ? undefined : text;
});
