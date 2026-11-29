import { getString } from '../utils/l10n';

/**
 * Short labels for the narrow toolbar. Simplified / Traditional Chinese keep
 * their script names 简 / 繁 in every UI language (like 日本語 in a language
 * picker): "ZH" cannot tell the two apart. Only Auto follows the UI language.
 */
const LABELS: Record<string, string> = {
	'en': 'EN',
	'english': 'EN',
	'zh': 'ZH',
	'中文': 'ZH',
	'zh-cn': '简',
	'简体中文': '简',
	'zh-tw': '繁',
	'繁體中文': '繁',
	'繁体中文': '繁',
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
/** Labels whose short form follows the UI language. */
const LOCALIZED: Record<string, string> = {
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
