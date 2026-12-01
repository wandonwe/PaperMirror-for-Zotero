/**
 * 5.4: where a translation request leaves for a provider — moved out of
 * readerSession.ts. Picks the provider (hedge target, page owner or the
 * configured one), refuses a missing key or an endpoint local-only mode does
 * not allow, scales the timeout with the payload, and hands language-model
 * requests to the sentence-unit path. The session supplies its state through
 * RequestExitDeps; nothing here reads Zotero.
 */
import { getString } from '../utils/l10n';
import { getProvider } from '../translation/providers/registry';
import { endpointHost } from '../translation/providers/types';
import { isMachineTranslationEngine } from '../translation/providers/providerTraits';
import { PaperMirrorError, type ProviderSettings, type TranslationRequest, type TranslationResponse } from '../types/models';
import type { TranslateHooks } from '../translation/translationManager';

export type TranslateRaw = (outgoing: TranslationRequest, signal?: AbortSignal) => Promise<TranslationResponse>;

export interface RequestExitDeps {
	/** The parallel pool (a hedge may name any member). */
	pool(): readonly string[];
	providerForPage(pageIndex: number): string;
	/** The configured provider (requests without a page). */
	defaultProvider(): string;
	providerSettingsFor(providerId: string): Promise<ProviderSettings>;
	localOnly(): boolean;
	/** The sentence-unit path for language-model providers (cache identity lives with the session). */
	translateUnits(
		request: TranslationRequest,
		translateRaw: TranslateRaw,
		signal: AbortSignal,
		settings: ProviderSettings,
		hooks?: TranslateHooks
	): Promise<TranslationResponse>;
}

/** Local-only mode admits only an endpoint on this computer. */
export function providerEndpointAllowed(settings: ProviderSettings, defaultBaseURL: string, localOnly: boolean): boolean {
	return !localOnly || /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(endpointHost(settings, defaultBaseURL));
}

export function assertProviderEndpointAllowed(settings: ProviderSettings, defaultBaseURL: string, localOnly: boolean): void {
	if (!providerEndpointAllowed(settings, defaultBaseURL, localOnly)) {
		throw new PaperMirrorError('HTTP_INSECURE', 'Local-only mode is enabled; configure a localhost endpoint.', { retryable: false });
	}
}

/**
 * Scale the request timeout with the PAYLOAD: a fixed 60 s was fine for a
 * one-block salvage but structurally too short for an 8000-char batch on a
 * slow/thinking model (whose honest generation time is 70–200 s) — the old
 * behavior was timeout → retry → same timeout → page dies "stuck". Rule:
 * base + 12 ms per source char, capped at 120 s (the manager's idle
 * watchdog is 150 s, so a full-length request can never trip it).
 */
export function requestTimeoutMs(baseMs: number, payloadChars: number): number {
	return Math.min(120000, Math.max(baseMs, 20000 + payloadChars * 12));
}

export async function sendTranslationRequest(
	deps: RequestExitDeps,
	request: TranslationRequest,
	signal: AbortSignal,
	hooks?: TranslateHooks
): Promise<TranslationResponse> {
	const chosen = hooks?.provider && deps.pool().includes(hooks.provider)
		? hooks.provider
		: typeof request.pageIndex === 'number'
		? deps.providerForPage(request.pageIndex)
		: deps.defaultProvider();
	const settings = await deps.providerSettingsFor(chosen);
	const provider = getProvider(settings.providerId);
	if (provider.requiresApiKey && !settings.apiKey) {
		throw new PaperMirrorError('NO_API_KEY', getString('papermirror-error-no-api-key'), { retryable: false });
	}
	assertProviderEndpointAllowed(settings, provider.defaultBaseURL, deps.localOnly());
	// A sentence boundary is a translation unit, even when the display retains
	// separate page/column blocks. MT services without structured part output
	// keep their existing contract; language-model providers translate the parts
	// together and the response is assembled back into the original block IDs.
	const translateRaw: TranslateRaw = (outgoing, activeSignal = signal) => {
		const payloadChars = outgoing.blocks.reduce((n, b) => n + b.text.length + (b.continuationUnit?.source.length ?? 0), 0);
		return provider.translate(
			outgoing,
			{ ...settings, timeoutMs: requestTimeoutMs(settings.timeoutMs, payloadChars) },
			{ signal: activeSignal, onAttempt: hooks?.onAttempt, onUsage: hooks?.onUsage, onParamHeal: hooks?.onParamHeal }
		).finally(() => {
			hooks?.onProgress?.();
		});
	};
	if (isMachineTranslationEngine(provider.id)) return translateRaw(request);
	return deps.translateUnits(request, translateRaw, signal, settings, hooks);
}
