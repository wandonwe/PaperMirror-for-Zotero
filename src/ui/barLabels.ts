import { getString } from '../utils/l10n';

/** Uppercase language codes for the narrow toolbar; Chinese scripts and Auto are localized below. */
const LABELS: Record<string, string> = {
	'en': 'EN',
	'english': 'EN',
	'zh': 'ZH',
	'中文': 'ZH',
	'ja': 'JA',
	'日本語': 'JA',
	'ko': 'KO',
	'한국어': 'KO',
	'de': 'DE',
	'deutsch': 'DE',
	'fr': 'FR',
	'français': 'FR',
	'es': 'ES',
	'español': 'ES',
	'ru': 'RU',
	'русский': 'RU'
};
/** Labels whose short form depends on the UI language ("简" in Chinese, "ZH" in English). */
const LOCALIZED: Record<string, string> = {
	'zh-cn': 'papermirror-lang-short-hans',
	'简体中文': 'papermirror-lang-short-hans',
	'zh-tw': 'papermirror-lang-short-hant',
	'繁體中文': 'papermirror-lang-short-hant',
	'繁体中文': 'papermirror-lang-short-hant',
	'auto': 'papermirror-lang-short-auto',
	'自动': 'papermirror-lang-short-auto',
	'自動': 'papermirror-lang-short-auto',
	'自动检测': 'papermirror-lang-short-auto',
	'自動偵測': 'papermirror-lang-short-auto',
	'auto-detect': 'papermirror-lang-short-auto'
};
export function shortLangLabel(label: string): string {
	const text = label.trim();
	const key = LOCALIZED[text.toLowerCase()] ?? LOCALIZED[text];
	if (key) return getString(key);
	return LABELS[text.toLowerCase()] ?? text.toUpperCase();
}
