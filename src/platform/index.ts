/**
 * The shared core imports the platform from here. Importing this module makes
 * the Zotero platform the default (the plugin and the existing tests); the iOS
 * bundle calls setPlatform() with its own before anything else runs.
 */
import { setDefaultPlatform } from './platform';
import { zoteroPlatform } from './zotero';

setDefaultPlatform(zoteroPlatform);

export { platform, setPlatform } from './platform';
export type {
	FileStore,
	PageSource,
	PlatformUI,
	HttpResult,
	HttpTransport,
	LogSink,
	PathStore,
	Platform,
	PrefStore,
	SecretBackend,
	SecretEntry
} from './platform';
