/**
 * The plugin imports its platform from here; importing it makes Zotero the
 * engine's default host.
 */
import { platform as enginePlatform, setDefaultPlatform, setPlatform as setEnginePlatform } from 'trace-pdf/host/platform';
import type { Platform } from './platform';
import { zoteroPlatform } from './zotero';

setDefaultPlatform(zoteroPlatform);

/** The running platform, with the plugin's own parts (only Zotero's, or a test's, is ever set). */
export const platform = (): Platform => enginePlatform() as Platform;

/** Tests only. */
export const setPlatform = (p: Platform | null): void => setEnginePlatform(p);

export type { SecretEntry } from 'trace-pdf/host/platform';
export type { Platform, PageSource } from './platform';
