/**
 * A provider's name in the UI language. Names that read the same everywhere
 * (OpenAI, Anthropic Claude, Groq…) have no entry and use their registry
 * `displayName`; the rest ("DeepSeek 深度求索", "微软翻译"…) come from the
 * locale files, so an English UI never shows a Chinese name and vice versa.
 */
import { getString } from '../../utils/l10n';

export function providerDisplayName(provider: { id: string; displayName: string }): string {
	const key = `papermirror-provider-name-${provider.id}`;
	const localized = getString(key);
	return localized && localized !== key ? localized : provider.displayName;
}
