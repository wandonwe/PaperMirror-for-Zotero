/**
 * 5.3: what the capsule says when a page fails to translate.
 *
 * Transport and provider errors carry fixed English messages (errors.ts,
 * httpClient.ts) meant for logs; the capsule used to show them as-is, so a
 * Chinese interface read "The request timed out after 60000 ms." — naming no
 * service and offering no way out. These codes now map to localized text that
 * names the service and says what to do. Errors created with a localized
 * message already (text layer, temperature, …) keep it.
 */
import { getString } from '../utils/l10n';
import type { PaperMirrorError } from '../types/models';

export function userFailureMessage(error: PaperMirrorError | undefined, provider: string): string | undefined {
	switch (error?.code) {
		case 'TIMEOUT':
			return getString('papermirror-error-unresponsive', { provider });
		case 'NETWORK':
			return getString('papermirror-error-unreachable', { provider });
		case 'INVALID_API_KEY':
			return getString('papermirror-error-invalid-api-key');
		case 'INVALID_MODEL':
			return getString('papermirror-error-invalid-model');
		case 'RATE_LIMITED':
			return getString('papermirror-error-rate-limited');
		case 'QUOTA_EXCEEDED':
			return getString('papermirror-error-quota-exceeded');
		default:
			return undefined;
	}
}
