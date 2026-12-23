/**
 * TRACE 6.0 (iOS M5b): "Test connection" in the app's settings — the plugin's
 * own test (provider.validateConfiguration, as the Zotero settings pane's
 * testConnection runs it), with the fields as typed, saved or not. A key
 * typed and not saved yet is used for this test only, in memory.
 */
import { providerSettingsFromPrefs } from '../translation/providerSettings';
import { getProvider } from '../translation/providers/registry';

export interface Probe {
	providerId: string;
	apiBaseURL?: string;
	model?: string;
	/** A key typed and not saved yet; else the saved one (Keychain) is used. */
	apiKey?: string;
}

export interface ProbeResult {
	ok: boolean;
	ms: number;
	httpStatus?: number;
	code?: string;
	message?: string;
}

export async function runProbe(probe: Probe): Promise<ProbeResult> {
	const started = Date.now();
	try {
		const saved = await providerSettingsFromPrefs(probe.providerId);
		const settings = {
			...saved,
			providerId: probe.providerId,
			apiBaseURL: (probe.apiBaseURL ?? saved.apiBaseURL ?? '').trim(),
			model: (probe.model ?? saved.model ?? '').trim(),
			apiKey: probe.apiKey?.trim() || saved.apiKey
		};
		const result = await getProvider(probe.providerId).validateConfiguration(settings);
		return { ok: result.ok, ms: result.elapsedMs ?? Date.now() - started, httpStatus: result.httpStatus, message: result.ok ? undefined : result.message };
	}
	catch (e) {
		return { ok: false, ms: Date.now() - started, code: String((e as { code?: string })?.code ?? 'UNKNOWN'), message: String((e as Error)?.message ?? e) };
	}
}
