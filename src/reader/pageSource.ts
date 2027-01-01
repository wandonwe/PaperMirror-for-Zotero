/**
 * TRACE 6.0 (iOS M1b) · the reader's pages, as text extraction and the overlay
 * see them. The Zotero reader (zoteroReaderAdapter, PDF.js inside Zotero)
 * implements it; the iOS app implements it over PDF.js in a WKWebView.
 * Types only, so the platform can name it without importing either reader.
 */
import type { PageData } from 'trace-pdf/types/models';
import type { PageQuarterTurn } from 'trace-pdf/pdf/overlayGeometry';
import type { SegmentScanStats } from 'trace-pdf/pdf/tableBorders';

export interface ReaderLike {
	itemID?: number;
	tabID?: string;
	type?: string;
	_item?: ZoteroItem;
	_iframe?: any;
	_iframeWindow?: Window & { document: Document };
	_internalReader?: any;
	_tabContainer?: any;
	_window?: any;
	navigate?: (location: unknown) => void;
}

export interface RawPageInfo {
	pageData: PageData;
	pageWidth: number;
	pageHeight: number;
}

export type TextContentApiState = 'available' | 'no-pdfdocument' | 'no-getpage' | 'unreachable';

export interface FullTextInfo {
	/** Whole-document plain text. NOTE: Zotero does NOT insert page delimiters. */
	text: string;
	extractedPages: number;
	totalPages: number;
}

export interface PageViewHandle {
	/** The .page element PDF.js renders into. */
	div: HTMLElement;
	/** Converts PDF coordinates to CSS pixels within `div`. */
	toCss(xPdf: number, yPdf: number): [number, number];
	/** Document of the inner PDF.js iframe (for creating nodes/styles). */
	doc: Document;
	/** Reader's additional rotation, relative to the PDF's intrinsic turn. */
	rotation: PageQuarterTurn;
	/** The affine viewport mapping, for same-size rotation/crop invalidation. */
	viewportKey: string;
	/** Unrounded viewport size; clientWidth/clientHeight lose subpixel zoom. */
	viewportWidth: number;
	viewportHeight: number;
}

export interface TextLayerItem {
	text: string;
	/** PDF.js font identity when the layer exposes it; CSS generic families are not identities. */
	fontName?: string;
	/** [x1, y1, x2, y2] in raw PDF coordinates (origin bottom-left). */
	rect: [number, number, number, number];
	fontSize?: number;
	/** 5.1: the run is set in a bold face (from the embedded font's PostScript name). */
	bold?: boolean;
}

export interface TextLayerPage {
	fontRepair?: {
		controlRuns: number;
		resolvedFonts: number;
		encodingFonts: number;
		remainingRuns: number;
		error: string;
		symbolGlyphs?: number;
		symbolFonts?: number;
		weights?: string;
	};
	items: TextLayerItem[];
	pageWidth: number;
	pageHeight: number;
	/** 5.2 (审核 B-N2): crop box origin [view[0], view[1]] when not (0, 0); items stay in user space. */
	origin?: [number, number];
}

export interface ImageBackgroundDiagnostics {
	repeatedRefs: number;
	candidates: number;
	pending: number;
	missingRef: number;
	nonRepeated: number;
	sampled: number;
	excluded: number;
	errors: string[];
}

type Rect = [number, number, number, number];

/** What the shared core calls on the reader (the Zotero adapter's signatures). */
export interface PageSource {
	getCurrentPageIndex(reader: ReaderLike): number;
	getFullTextInfo(itemID: number): Promise<FullTextInfo>;
	getImageBackgroundDiagnostics(reader: ReaderLike, pageIndex: number): ImageBackgroundDiagnostics | undefined;
	getImageRectsPdf(reader: ReaderLike, pageIndex: number): Promise<Rect[] | null>;
	getPageBackground(reader: ReaderLike, pageIndex: number): [number, number, number] | null;
	getPageCount(reader: ReaderLike): number;
	getPageData(reader: ReaderLike, pageIndex: number): Promise<RawPageInfo>;
	getPageEdgesPdf(reader: ReaderLike, pageIndex: number): Promise<Rect[] | null>;
	getPageView(reader: ReaderLike, pageIndex: number): PageViewHandle | null;
	getRenderedPageIndexes(reader: ReaderLike): number[];
	getTextContentItems(reader: ReaderLike, pageIndex: number, note?: (reason: string) => void): Promise<TextLayerPage | null>;
	getTextContentItemsLight(reader: ReaderLike, pageIndex: number): Promise<TextLayerPage | null>;
	getTextLayerItems(reader: ReaderLike, pageIndex: number): TextLayerPage | null;
	hasRenderedTextLayer(reader: ReaderLike, pageIndex: number): boolean;
	injectPdfStyle(reader: ReaderLike, id: string, css: string): void;
	lastEdgeScanStats(): SegmentScanStats | null;
	onPdfRenderEvents(reader: ReaderLike, handler: (pageIndex: number | null) => void, eventNames?: string[]): () => void;
	probeTextContentApi(reader: ReaderLike): TextContentApiState;
	removePdfStyle(reader: ReaderLike, id: string): void;
	repairTextLayerSymbols(reader: ReaderLike, pageIndex: number, page: TextLayerPage | null): Promise<TextLayerPage | null>;
	textLayerExists(reader: ReaderLike, pageIndex: number): boolean;
	waitForTextLayer(reader: ReaderLike, pageIndex: number, timeoutMs?: number, coldMs?: number): Promise<boolean>;
	readonly PDF_GEOMETRY_EVENTS: string[];
}
