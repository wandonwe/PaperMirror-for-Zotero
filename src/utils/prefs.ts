/**
 * Typed access to plugin preferences.
 * All keys live under extensions.zotero.bilingualReader.*
 * The Zotero platform adds that prefix (src/platform/zotero.ts); the engine reads the same keys.
 */
import { platform } from '../platform';

export type PrefKey =
	'provider'
	| 'apiBaseURL'
	| 'model'
	| 'providerProfiles'
	| 'providerConfigMigrated'
	| 'sourceLanguage'
	| 'targetLanguage'
	| 'timeoutMs'
	| 'maxConcurrentRequests'
	| 'perfMode'
	| 'providerConcurrency'
	| 'customPrompt'
	| 'translateCaptions'
	| 'translateReferences'
	| 'useContext'
	| 'judgeSentences'
	| 'autoPrefetch'
	| 'paneSide'
	| 'syncScroll'
	| 'autoExplainSelection'
	| 'showOriginal'
	| 'viewMode'
	| 'paneView'
	| 'articleFontSize'
	| 'fontSizeFactor'
	| 'lineHeightFactor'
	| 'noTranslateList'
	| 'overlayEnabled'
	| 'overlayDisplayMode'
	| 'overlayFitMode'
	| 'overlayPeekHover'
	| 'debugLogging'
	| 'privacyNoticeAccepted'
	| 'allowHTTPEndpoint'
	| 'localOnlyMode'
	| 'glossaryGlobal'
	| 'apiKeyFallback'
	| 'parallelProviders'
	| 'layoutMigration'
	| 'refiners';

export function getPref<T = unknown>(key: PrefKey, fallback?: T): T {
	try {
		const value = platform().prefs.get(key);
		if (value === undefined || value === null) {
			return fallback as T;
		}
		return value as T;
	}
	catch {
		return fallback as T;
	}
}

export function setPref(key: PrefKey, value: unknown): void {
	platform().prefs.set(key, value);
}

export function clearPref(key: PrefKey): void {
	try {
		platform().prefs.clear(key);
	}
	catch {
		// ignore
	}
}

export function registerPrefObserver(key: PrefKey, handler: (value: unknown) => void): symbol | string {
	return platform().prefs.observe(key, handler);
}

export function unregisterPrefObserver(id: symbol | string): void {
	platform().prefs.unobserve(id);
}
