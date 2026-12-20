/**
 * The user's no-translate list (preference noTranslateList): one term per
 * line, at least two characters, lines starting with # are comments. Shared
 * by the plugin's reader session and the iOS reader (TRACE 6.0 M5a), which
 * read it the same way.
 */
export function noTranslateTerms(value: unknown): string[] {
	return String(value ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => l.length >= 2 && !l.startsWith('#'));
}
