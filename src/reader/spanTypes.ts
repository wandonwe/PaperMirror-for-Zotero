/**
 * 5.4: the text runs and lines the extractor works on (types only).
 *
 * Moved out of spanBlockBuilder.ts: seven extractor modules named these types
 * and so imported the builder, which imports them back (type-only cycles).
 * spanBlockBuilder.ts re-exports them.
 */
import type { Rect } from './paragraphHeuristics';

/** One text run with its rect in PDF coordinates [x1, y1, x2, y2] (y up). */
export interface SpanItem {
	text: string;
	rect: Rect;
	fontSize?: number;
	/** 5.1: set in a bold face (embedded font name). Absent = not known / not bold. */
	bold?: boolean;
	/** TRACE P1.6: index of this run in the page's run list (span provenance). */
	sid?: number;
}

export interface SpanLine {
	items: SpanItem[];
	rect: Rect;
	fontSize: number;
}
