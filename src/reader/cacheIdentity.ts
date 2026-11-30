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
 *
 * 5.4: also the page key and segment context the session used to assemble
 * itself (configIdentityOf, settingsIdentityHash, pageCacheKeyParts,
 * segmentContextParts).
 * Pure.
 */
import { hashSourceTexts, type CacheKeyParts, type SegmentContextParts } from '../cache/cacheSchema';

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

// ---- 5.4: page and segment identity, moved out of readerSession.ts ----------

/** The explicit settings that change a translation (custom prompt, glossary, do-not-translate list). */
export function configIdentityOf(prefs: { customPrompt: string; glossary: string; noTranslate: string }): ConfigIdentity {
	return {
		customPromptHash: hashSourceTexts([prefs.customPrompt]),
		glossaryHash: hashSourceTexts([prefs.glossary]),
		noTranslateHash: hashSourceTexts([prefs.noTranslate])
	};
}

/**
 * 会改变译文的**服务商配置**的折叠哈希 (v5, 审核 P3): 不同端点/代理后面
 * 可能是完全不同的模型,温度与推理强度直接改变输出,useContext 改变请求
 * 携带的上文 —— 任何一项变了,旧译文都不该再命中。页面键与段落 context 共用,
 * 读写必然一致。
 *
 * maxOutputTokens **不**计入 (2.1.7, 计划 API-1): 它只是输出的安全上限、不
 * 决定已完整译文的内容;而截断的译文本就被 isTruncatedTranslation 拦下、不
 * 入缓存。此前把它计入 → 用户为解决个别截断把上限 4k 调到 8k,会作废整篇
 * 页面+段落缓存全量重译一遍(数万 token 白烧)。移出后:调高上限只让个别
 * 曾截断的段重译,其余照旧命中;调低的极端情形至多个别长段重译。
 */
export function settingsIdentityHash(
	settings: { apiBaseURL?: string; apiPath?: string; reasoning?: string; maxOutputTokens?: number; temperature?: number },
	useContext: boolean
): string {
	return hashSourceTexts([
		settings.apiBaseURL ?? '',
		settings.apiPath ?? '',
		settings.reasoning ?? '',
		String(settings.temperature ?? ''),
		String(useContext)
	]);
}

export interface IdentityInput {
	attachmentKey: string;
	/** '' when the file hash is unknown. */
	fileHash: string;
	settings: { providerId: string; model: string; apiBaseURL?: string; apiPath?: string; reasoning?: string; maxOutputTokens?: number; temperature?: number };
	config: ConfigIdentity;
	useContext: boolean;
	promptVersion: number;
}

/** The per-segment store's context (see cacheSchema). */
export function segmentContextParts(input: IdentityInput): SegmentContextParts {
	return {
		attachmentKey: input.attachmentKey,
		fileHash: input.fileHash || 'nohash',
		provider: input.settings.providerId,
		model: input.settings.model,
		promptVersion: input.promptVersion,
		...input.config,
		settingsHash: settingsIdentityHash(input.settings, input.useContext)
	};
}

/** A page's cache key. */
export function pageCacheKeyParts(input: IdentityInput & { pageIndex: number; languages: { source: string; target: string }; texts: string[] }): CacheKeyParts {
	return {
		attachmentKey: input.attachmentKey,
		fileHash: input.fileHash || 'nohash',
		pageIndex: input.pageIndex,
		sourceLanguage: input.languages.source,
		targetLanguage: input.languages.target,
		provider: input.settings.providerId,
		model: input.settings.model,
		// 代码常量,不读 promptVersion 首选项 (审核 P0): prefs.js 固定的 1
		// 曾把代码里的 v2 永远压回 v1,提示词升级从未真正让缓存失效。
		promptVersion: input.promptVersion,
		// 自定义提示词 / 术语表 / 不译词都是译文身份的一部分 (v3):
		// 改了其中任何一个,旧译文都不该再命中。
		...input.config,
		// 端点/高级参数/useContext 同为译文身份 (v5, 审核 P3)。
		settingsHash: settingsIdentityHash(input.settings, input.useContext),
		sourceTextHash: hashSourceTexts(input.texts)
	};
}
