/**
 * TRACE 6.0 (iOS M3b): translation in the iOS app, with the plugin's own parts:
 * TranslationManager (batching, retries, validation, sentence units across
 * columns and pages), sendTranslationRequest (provider choice, key check,
 * timeouts), providerSettingsFromPrefs (each provider's Base URL, model, key)
 * and ContinuationUnitStore. Only the host side is the app's: blocks come from
 * the shared structure pipeline, settings from the app's prefs and Keychain.
 * The page cache (M3c) is not kept yet: a page is translated when asked.
 */
import { TranslationManager, type PageTranslationState } from '../translation/translationManager';
import { sendTranslationRequest } from '../reader/requestExit';
import { providerSettingsFromPrefs } from '../translation/providerSettings';
import { ContinuationUnitStore } from '../translation/continuationUnitStore';
import { defaultTargetFor, SourceLanguageLatch } from '../utils/languageDetector';
import { getPref } from '../utils/prefs';
import type { SourceBlock } from '../types/models';

export interface SessionHost {
	pageCount: number;
	title: string;
	/** The page's blocks from the structure pipeline (waits for it). */
	blocksFor(pageIndex: number): Promise<SourceBlock[]>;
	onPage(state: PageTranslationState): void;
}

/** The provider the app's settings name (the free web engines are not offered on iOS). */
export const providerId = (): string => getPref<string>('provider', 'openai');

export function createTranslation(host: SessionHost): TranslationManager {
	const units = new ContinuationUnitStore();
	const latch = new SourceLanguageLatch();
	return new TranslationManager(
		{
			extractPage: pageIndex => host.blocksFor(pageIndex),
			translateRequest: (request, signal, hooks) =>
				sendTranslationRequest(
					{
						pool: () => [],
						providerForPage: () => providerId(),
						defaultProvider: () => providerId(),
						providerSettingsFor: id => providerSettingsFromPrefs(id),
						localOnly: () => getPref<boolean>('localOnlyMode', false),
						translateUnits: (req, translateRaw, sig, settings, h) =>
							units.translate(
								req,
								translateRaw,
								sig,
								`ios:${settings.providerId}:${settings.model ?? ''}:${req.sourceLanguage}>${req.targetLanguage}`,
								{ onProgress: h?.onProgress }
							)
					},
					request,
					signal,
					hooks
				),
			readCache: async () => null,
			writeCache: async () => {},
			getLanguages: sample => {
				const prefSource = getPref<string>('sourceLanguage', 'auto'), prefTarget = getPref<string>('targetLanguage', 'auto');
				const source = prefSource !== 'auto' ? prefSource : latch.resolve(sample);
				const target = prefTarget !== 'auto' ? prefTarget : defaultTargetFor(/^zh(?:-|$)/i.test(source) ? 'zh' : source === 'en' ? 'en' : 'other');
				return { source, target };
			},
			getDocumentTitle: () => host.title,
			getGlossary: () => [],
			getNoTranslate: () => [],
			useContext: () => getPref<boolean>('useContext', true),
			pageCount: () => host.pageCount
		},
		{ onPageUpdate: state => host.onPage(state) },
		// Pages are translated when the reader asks; no prefetch yet (M3c).
		{ prefetch: false }
	);
}
