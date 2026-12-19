/**
 * The web bundle's stand-in for src/reader/zoteroReaderAdapter.ts (TRACE 6.0,
 * iOS M1c). The core falls back to the Zotero reader when platform().reader is
 * absent; in the web bundle there is no Zotero reader, so every call says so
 * instead of touching Zotero. The iOS app supplies platform().reader (PDF.js).
 */
import type { PageSource } from '../reader/pageSource';

export type * from '../reader/pageSource';

function missing(name: string): never {
	throw new Error(`PaperMirror web core: no page source (${name}). Call setPlatform() with a platform that has a reader.`);
}

export const getCurrentPageIndex: PageSource['getCurrentPageIndex'] = () => missing('getCurrentPageIndex');
export const getFullTextInfo: PageSource['getFullTextInfo'] = () => missing('getFullTextInfo');
export const getImageBackgroundDiagnostics: PageSource['getImageBackgroundDiagnostics'] = () => missing('getImageBackgroundDiagnostics');
export const getImageRectsPdf: PageSource['getImageRectsPdf'] = () => missing('getImageRectsPdf');
export const getPageBackground: PageSource['getPageBackground'] = () => missing('getPageBackground');
export const getPageCount: PageSource['getPageCount'] = () => missing('getPageCount');
export const getPageData: PageSource['getPageData'] = () => missing('getPageData');
export const getPageEdgesPdf: PageSource['getPageEdgesPdf'] = () => missing('getPageEdgesPdf');
export const getPageView: PageSource['getPageView'] = () => missing('getPageView');
export const getRenderedPageIndexes: PageSource['getRenderedPageIndexes'] = () => missing('getRenderedPageIndexes');
export const getTextContentItems: PageSource['getTextContentItems'] = () => missing('getTextContentItems');
export const getTextContentItemsLight: PageSource['getTextContentItemsLight'] = () => missing('getTextContentItemsLight');
export const getTextLayerItems: PageSource['getTextLayerItems'] = () => missing('getTextLayerItems');
export const hasRenderedTextLayer: PageSource['hasRenderedTextLayer'] = () => missing('hasRenderedTextLayer');
export const injectPdfStyle: PageSource['injectPdfStyle'] = () => missing('injectPdfStyle');
export const lastEdgeScanStats: PageSource['lastEdgeScanStats'] = () => missing('lastEdgeScanStats');
export const onPdfRenderEvents: PageSource['onPdfRenderEvents'] = () => missing('onPdfRenderEvents');
export const probeTextContentApi: PageSource['probeTextContentApi'] = () => missing('probeTextContentApi');
export const removePdfStyle: PageSource['removePdfStyle'] = () => missing('removePdfStyle');
export const repairTextLayerSymbols: PageSource['repairTextLayerSymbols'] = () => missing('repairTextLayerSymbols');
export const textLayerExists: PageSource['textLayerExists'] = () => missing('textLayerExists');
export const waitForTextLayer: PageSource['waitForTextLayer'] = () => missing('waitForTextLayer');
export const PDF_GEOMETRY_EVENTS: PageSource['PDF_GEOMETRY_EVENTS'] = [];
