/**
 * TRACE 6.0 (iOS M3b): translation in the iOS app, with the plugin's own parts:
 * TranslationManager (batching, retries, validation, sentence units across
 * columns and pages), sendTranslationRequest (provider choice, key check,
 * timeouts), providerSettingsFromPrefs (each provider's Base URL, model, key)
 * and ContinuationUnitStore. Only the host side is the app's: blocks come from
 * the shared structure pipeline, settings from the app's prefs and Keychain.
 * M3c: the plugin's cache too — whole pages and sentence units, keyed as the
 * plugin keys them (cacheIdentity.ts: document, provider, model, settings,
 * languages, prompt version, source text), written through platform().files
 * into the app's data folder. A page translated once is never paid for again.
 */
import { TranslationManager, type PageTranslationState } from '../translation/translationManager';
import { sendTranslationRequest } from '../reader/requestExit';
import { providerSettingsFromPrefs } from '../translation/providerSettings';
import { ContinuationUnitStore } from '../translation/continuationUnitStore';
import { defaultTargetFor, SourceLanguageLatch } from '../utils/languageDetector';
import { getPref } from '../utils/prefs';
import type { ProviderSettings, SourceBlock, TranslatedBlock } from '../types/models';
import * as cacheManager from '../cache/cacheManager';
import { configIdentityOf, pageCacheKeyParts, segmentContextParts, type IdentityInput } from '../reader/cacheIdentity';
import { attachmentDirName } from '../cache/cacheSchema';
import { contextualSourceText } from '../translation/sourceContinuity';
import { PROMPT_VERSION } from '../translation/promptBuilder';
import { parseGlossaryJSON } from '../translation/glossary';
import { EnginePool } from './enginePool';
import { noTranslateTerms } from '../translation/noTranslateList';

export interface SessionHost {
	pageCount: number;
	title: string;
	/** The document's identity for the cache (PDF.js fingerprint). */
	docKey: string;
	/** Translate the pages after the one asked for, ahead of the reader (M3c). */
	prefetch?: boolean;
	/** The page's blocks from the structure pipeline (waits for it). */
	blocksFor(pageIndex: number): Promise<SourceBlock[]>;
	onPage(state: PageTranslationState): void;
	/** The page's service is busy or out of reach: asked again after a wait. */
	onWait?(pageIndex: number, code: string): void;
	/** Translations that came with the app (the sample paper). */
	builtIn?(blocks: readonly SourceBlock[], target: string): TranslatedBlock[] | null;
	/** The page is drawn: its translation stays in memory. */
	shows?(pageIndex: number): boolean;
}

/** The provider the app's settings name (the free web engines are not offered on iOS). */
export const providerId = (): string => getPref<string>('provider', 'openai');

/** The page cache's folder for a paper, by name (the app shares its files between the reader's devices). */
export const cacheFolder = (docKey: string): string => attachmentDirName(`ios:${docKey}`, docKey);

export function createTranslation(host: SessionHost, engines: EnginePool = EnginePool.single(providerId())): TranslationManager {
	const units = new ContinuationUnitStore();
	const latch = new SourceLanguageLatch();
	const languages = (sample: string) => {
		const prefSource = getPref<string>('sourceLanguage', 'auto'), prefTarget = getPref<string>('targetLanguage', 'auto');
		const source = prefSource !== 'auto' ? prefSource : latch.resolve(sample);
		const target = prefTarget !== 'auto' ? prefTarget : defaultTargetFor(/^zh(?:-|$)/i.test(source) ? 'zh' : source === 'en' ? 'en' : 'other');
		return { source, target };
	};
	const identity = (settings: ProviderSettings): IdentityInput => ({
		attachmentKey: `ios:${host.docKey}`,
		fileHash: host.docKey,
		settings: { ...settings, model: settings.model ?? '' },
		config: configIdentityOf({
			customPrompt: getPref<string>('customPrompt', ''),
			glossary: getPref<string>('glossaryGlobal', '[]'),
			noTranslate: String(getPref<string>('noTranslateList', '') ?? '')
		}),
		useContext: getPref<boolean>('useContext', true),
		promptVersion: PROMPT_VERSION
	});
	const pageKey = async (pageIndex: number, blocks: SourceBlock[], provider = engines.canonical(pageIndex)) =>
		pageCacheKeyParts({
			...identity(await providerSettingsFromPrefs(provider)),
			pageIndex,
			languages: languages(blocks.map(b => b.sourceText).join('\n').slice(0, 2000)),
			texts: blocks.map(contextualSourceText)
		});
	/** The segment store of the service a page's cache entry is kept under. */
	const pageSegments = async (pageIndex: number) => segmentContextParts(identity(await providerSettingsFromPrefs(engines.canonical(pageIndex))));
	const segments = async () => segmentContextParts(identity(await providerSettingsFromPrefs(providerId())));
	const manager = new TranslationManager(
		{
			extractPage: pageIndex => host.blocksFor(pageIndex),
			translateRequest: (request, signal, hooks) =>
				sendTranslationRequest(
					{
						pool: () => engines.members,
						providerForPage: pageIndex => engines.forPage(pageIndex),
						defaultProvider: () => providerId(),
						providerSettingsFor: id => providerSettingsFromPrefs(id),
						localOnly: () => getPref<boolean>('localOnlyMode', false),
						translateUnits: (req, translateRaw, sig, settings, h) =>
							units.translate(
								req,
								translateRaw,
								sig,
								`ios:${settings.providerId}:${settings.model ?? ''}:${req.sourceLanguage}>${req.targetLanguage}`,
								{
									onProgress: h?.onProgress,
									// Sentence units in the plugin's segment store, as the plugin keeps them.
									readUnit: async key => {
										const stored = (await cacheManager.readSegments(await segments(), [key])).get(key);
										if (!stored) return null;
										try {
											const parsed: unknown = JSON.parse(stored);
											return Array.isArray(parsed) && parsed.every(t => typeof t === 'string') ? parsed as string[] : null;
										}
										catch {
											return null;
										}
									},
									writeUnit: async (key, translations) => {
										await cacheManager.writeSegments(await segments(), [{ hash: key, translatedText: JSON.stringify(translations) }]);
									}
								}
							)
					},
					request,
					signal,
					hooks
				),
			readCache: async (pageIndex, blocks): Promise<TranslatedBlock[] | null> => {
				const own = await cacheManager.readPage(await pageKey(pageIndex, blocks));
				if (own) return own;
				// Before paying for a page: did another of the chosen services translate it already?
				for (const id of engines.alsoCachedUnder(pageIndex)) {
					const other = await cacheManager.readPage(await pageKey(pageIndex, blocks, id));
					if (other) return other;
				}
				return host.builtIn?.(blocks, languages(blocks.map(b => b.sourceText).join('\n').slice(0, 2000)).target) ?? null;
			},
			writeCache: async (pageIndex, blocks, translations) =>
				cacheManager.writePage(await pageKey(pageIndex, blocks), translations, engines.forPage(pageIndex)),
			// iOS audit: paragraph by paragraph too, as the plugin does: a page with one paragraph missing is not in the
			// page cache, and was paid for again in full; the shorter texts asked for to fit were as well.
			readSegments: async (pageIndex, hashes) => cacheManager.readSegments(await pageSegments(pageIndex), hashes),
			writeSegments: async (pageIndex, entries) => cacheManager.writeSegments(await pageSegments(pageIndex), entries),
			isPageInUse: pageIndex => host.shows?.(pageIndex) === true,
			laneFor: pageIndex => engines.forPage(pageIndex),
			poolSize: () => engines.members.length,
			getLanguages: languages,
			getDocumentTitle: () => host.title,
			// M5a: the glossary and no-translate list the cache identity already counts (configIdentityOf), as the plugin reads them.
			getGlossary: () => parseGlossaryJSON(getPref<string>('glossaryGlobal', '[]') ?? '[]'),
			getNoTranslate: () => noTranslateTerms(getPref<string>('noTranslateList', '')),
			useContext: () => getPref<boolean>('useContext', true),
			pageCount: () => host.pageCount
		},
		{
			onPageUpdate: state => host.onPage(state),
			onProviderUnstable: pageIndex => engines.rotate(pageIndex),
			onRetryWait: (pageIndex, code) => host.onWait?.(pageIndex, code)
		},
		// M3c: with "translate while reading" the pages after the one in view follow.
		{ prefetch: host.prefetch === true }
	);
	engines.attach(manager);
	return manager;
}
