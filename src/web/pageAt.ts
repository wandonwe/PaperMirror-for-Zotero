/**
 * The page in view: the first whose lower edge (with the gap under it) is below
 * the middle of the view. Past the end of the paper — the space under the last
 * page, or the bounce — it is the last page, not the first: the page number
 * jumped back to 1 there, and "translate this page" with it.
 */
export function pageAt(pages: readonly { page: number; bottom: number }[], middle: number, gap: number): number {
	return (pages.find(p => p.bottom + gap > middle) ?? pages[pages.length - 1])?.page ?? 1;
}

/** The room above the first page, and between a page jumped to and the bars, CSS px (reader.html has the same 8). */
export const TOP_ROOM = 8;

/**
 * Where the paper stands when the room under the bars changes: the place under them stays there. At the head of
 * the paper that is the head: a paper just opened (scrolled by a few pixels to page 1 before the bars had their
 * height) moved up with them, and its first lines were under the bars.
 */
export function scrollForInset(scrollY: number, before: number, after: number, jumped = false): number {
	// A page just jumped to stands under the bars wherever they end: the room over it grew by as much.
	if (jumped) return scrollY;
	return scrollY <= TOP_ROOM ? 0 : Math.max(0, scrollY + after - before);
}

/**
 * Where the paper stands when its pages change size (the printed leaf appears beside it, a rotation): the same line
 * of the page under the bars. `past`: how far that line was below the page's top. The room above a page does not
 * grow or shrink with it: taken as part of it, a paper just opened on an iPad went 46 px up behind the bars.
 */
export function scrollAfterResize(before: { scrollY: number; past: number; height: number }, page: { top: number; height: number }, inset: number): number {
	if (before.scrollY <= TOP_ROOM) return 0;
	const past = before.past > 0 ? before.past * page.height / Math.max(1, before.height) : before.past;
	return Math.max(0, page.top + past - inset);
}

/**
 * Where to look for it. The middle of the view, unless the pages are so small that the middle lies
 * beyond the page being read (two of them in view, the leaf of an iPad's open book: a paper just
 * opened said 2 / 16): then half a page under the bars. At the very end of the paper, its end — the
 * last page may never come up that far.
 */
export function readingLine(view: { top: number; height: number; under: number; maxTop: number }, pageHeight: number): number {
	const middle = view.top + view.height / 2;
	if (view.maxTop > 10 && view.top >= view.maxTop - 2) return Math.max(middle, view.top + view.height);
	return pageHeight > 0 ? Math.min(middle, view.under + pageHeight / 2) : middle;
}
