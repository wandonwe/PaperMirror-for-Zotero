/**
 * The web bundle's stand-in for src/platform/zotero.ts (TRACE 6.0, iOS M1c):
 * there is no Zotero platform to fall back to, so using the core before
 * setPlatform() fails with a clear message instead of a Zotero ReferenceError.
 */
import type { Platform } from '../platform/platform';

export function zoteroPlatform(): Platform {
	throw new Error('PaperMirror web core: no platform. Call setPlatform() before anything else.');
}
