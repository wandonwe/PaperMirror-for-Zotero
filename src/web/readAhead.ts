/**
 * TRACE 6.0 (iOS): the page the reader has come to is translated, and with "translate while reading" the pages
 * beside it. The manager has to be told where the reader is: only asked for a page, it took page 1 for the page in
 * view, and nothing beyond page 2 was ever translated ahead. Told, it also drops what was flown past.
 */
export interface ReadingManager {
	setCurrentPage(pageIndex: number): void;
	ensurePage(pageIndex: number, priority: number, options: { foreground: boolean }): Promise<unknown>;
}

/** `page` is 1-based. While the whole paper is under way its pages are not dropped for the one in view. */
export function readPage(manager: ReadingManager, page: number, mode: { ahead: boolean; whole: boolean }): void {
	if (mode.ahead && !mode.whole) manager.setCurrentPage(page - 1);
	else void manager.ensurePage(page - 1, 0, { foreground: true });
}
