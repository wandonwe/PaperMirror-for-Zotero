/**
 * 跨页续句的缓存身份 (5.2, 审核 D-03).
 *
 * Before 5.2 the identity of a block with cross-page context, and of a shared
 * sentence unit, hashed the whole `providerProfiles` and `parallelProviders`
 * prefs. Changing ANY setting of ANY provider — another provider's key or
 * model, adding a parallel provider — re-translated every such block (about
 * 17% of body text). Now it holds only what changes the translation:
 *  - block identity: the explicit configuration (custom prompt, glossary,
 *    do-not-translate list) and whether context is sent. Provider, model and
 *    endpoint settings are already part of the page and segment keys.
 *  - sentence-unit namespace: the same, plus the provider that actually
 *    translates the unit — id, model, translation-affecting settings — the
 *    prompt version and the language pair. Units are stored under one shared
 *    context, so this namespace is their only provider identity.
 * Pure.
 */
import { hashSourceTexts } from '../cache/cacheSchema';

export interface ConfigIdentity {
	customPromptHash: string;
	glossaryHash: string;
	noTranslateHash: string;
}

export function blockContinuityIdentity(config: ConfigIdentity, useContext: boolean): string {
	return hashSourceTexts(['continuity.v2', JSON.stringify(config), String(useContext)]);
}

export function unitNamespace(
	config: ConfigIdentity,
	useContext: boolean,
	translator: { providerId: string; model: string; settingsHash: string },
	promptVersion: number | string,
	languages: { source: string; target: string }
): string {
	return hashSourceTexts([
		'continuity-unit.v2',
		JSON.stringify(config),
		String(useContext),
		translator.providerId,
		translator.model,
		translator.settingsHash,
		String(promptVersion),
		languages.source,
		languages.target
	]);
}
