/**
 * The page in view: the first whose lower edge (with the gap under it) is below
 * the middle of the view. Past the end of the paper — the space under the last
 * page, or the bounce — it is the last page, not the first: the page number
 * jumped back to 1 there, and "translate this page" with it.
 */
export function pageAt(pages: readonly { page: number; bottom: number }[], middle: number, gap: number): number {
	return (pages.find(p => p.bottom + gap > middle) ?? pages[pages.length - 1])?.page ?? 1;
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
