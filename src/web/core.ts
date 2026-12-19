/**
 * Entry of the web core bundle (TRACE 6.0, iOS M1c): the shared PaperMirror
 * core without Zotero, for the iOS app's WKWebView. Built by
 * scripts/build-web.mjs, which swaps the Zotero platform and the Zotero reader
 * adapter for the stubs in this folder; tests/unit/webBundle60.test.ts checks
 * no Zotero-only module gets in and that the bundle runs with no Zotero globals.
 *
 * The app calls setPlatform() first (prefs, files, secrets, HTTP, reader).
 */
import { installAbortPolyfill } from '../utils/abortPolyfill';

installAbortPolyfill();

export { platform, setPlatform } from '../platform';
export type { PageSource, Platform } from '../platform';
export { structureSpanPage, type PageStructure, type SpanPage } from '../reader/pagePipeline';
export { buildSampledDocumentStyle, documentStyleSample } from '../reader/documentStyle';
export { TextExtractor } from '../reader/textExtractor';

/** Bumped when the bundle's API changes, so the app can check what it loaded. */
export const WEB_CORE_API = 1;
