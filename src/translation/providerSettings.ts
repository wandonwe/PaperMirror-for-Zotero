/**
 * One provider's settings from the prefs and the credential store (its own
 * Base URL, model and advanced parameters, its API key). Moved unchanged from
 * ReaderSession (TRACE 6.0, iOS M3b) so the iOS app reads them the same way.
 */
import { getApiKey } from '../security/credentialStore';
import { registerUrlCredentials } from '../security/logSanitizer';
import { effectiveProviderConfig, parseProviderProfiles } from './providerProfiles';
import { getPref } from '../utils/prefs';
import type { ProviderSettings } from '../types/models';

export async function providerSettingsFromPrefs(providerId: string): Promise<ProviderSettings & { allowInsecureHTTP?: boolean }> {
	const profiles = parseProviderProfiles(getPref<string>('providerProfiles', '{}'));
	const { apiBaseURL, model } = effectiveProviderConfig(profiles, providerId);
	const profile = profiles[providerId] ?? {};
	// 注册 URL 内凭据 (2.1.0, 审核 S1): ?key=… 形式的密钥不经 getApiKey,
	// 在这里入库让 sanitizer 精确替换能命中它(诊断/日志/回显)。
	registerUrlCredentials(apiBaseURL);
	registerUrlCredentials((profile.apiPath ?? '').trim());
	const apiKey = await getApiKey(providerId);
	return {
		providerId,
		apiBaseURL,
		apiKey,
		model,
		timeoutMs: getPref<number>('timeoutMs', 60000),
		customPrompt: getPref<string>('customPrompt', ''),
		allowInsecureHTTP: getPref<boolean>('allowHTTPEndpoint', false),
		// Advanced, opt-in per-provider params (unset → request unchanged).
		apiPath: (profile.apiPath ?? '').trim() || undefined,
		reasoning: profile.reasoning,
		maxOutputTokens: profile.maxOutputTokens,
		temperature: profile.temperature
	};
}
