/**
 * Asks the user's own language model whether a sentence goes on over a column or a page (engine: seamJudge). Off unless
 * the preference `judgeSentences` is on and a service that can answer is set up; every failure leaves the rules' decision.
 */
import type { ProviderSettings } from 'trace-pdf/types/models';
import type { TranslationProvider } from 'trace-pdf/translate/providers/types';

/** The engine stops waiting at 12 s; the request is ended with it. */
const ANSWER_MS = 12_000;

export interface JudgeHost {
	enabled(): boolean;
	/** The services in use, that of the page first. */
	providerIds(pageIndex: number): string[];
	provider(id: string): TranslationProvider;
	settings(id: string): Promise<ProviderSettings>;
	/** Throws where the user's settings forbid the address (local-only mode). */
	assertAllowed(settings: ProviderSettings, defaultBaseURL: string): void;
	/** Pages read for an export or from the cache: these never send anything. */
	readOnly(pageIndex: number): boolean;
	/** Ends when the reader is closed. */
	closed(): boolean;
}

export type SentenceJudge = (prompt: string, pageIndex: number) => Promise<string>;

export function sentenceJudge(host: JudgeHost): SentenceJudge | undefined {
	const able = (pageIndex: number): string | undefined => host.providerIds(pageIndex).find(id => typeof host.provider(id).complete === 'function');
	if (!host.enabled() || !able(0)) return undefined;
	return async (prompt, pageIndex) => {
		if (host.closed()) throw new Error('the reader is closed');
		if (host.readOnly(pageIndex)) throw new Error('read from the cache only');
		const id = able(pageIndex);
		if (!id) throw new Error('no service that can answer');
		const provider = host.provider(id), settings = await host.settings(id);
		if (provider.requiresApiKey && !settings.apiKey) throw new Error('no key');
		host.assertAllowed(settings, provider.defaultBaseURL);
		const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ANSWER_MS);
		try {
			return await provider.complete!(prompt, settings, { signal: stop.signal });
		}
		finally {
			clearTimeout(timer);
		}
	};
}
