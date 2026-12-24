/**
 * The page in view: the first whose lower edge (with the gap under it) is below
 * the middle of the view. Past the end of the paper — the space under the last
 * page, or the bounce — it is the last page, not the first: the page number
 * jumped back to 1 there, and "translate this page" with it.
 */
export function pageAt(pages: readonly { page: number; bottom: number }[], middle: number, gap: number): number {
	return (pages.find(p => p.bottom + gap > middle) ?? pages[pages.length - 1])?.page ?? 1;
}
