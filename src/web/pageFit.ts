/**
 * iOS polish: "fit to text". A paper's printed margins take a fifth of a
 * phone's width; without them the same page is drawn larger. The paper gets one
 * scale and one shift from where its text stands (upright text only: the
 * download notice set along the edge does not count), so pages do not jump
 * in size; a page whose text or picture reaches further out gets a wider window
 * of its own. Nothing is cut that the page's content reaches.
 */
export interface Extent {
	/** Left and right end of the content, as fractions of the page's width. */
	left: number;
	right: number;
}

export interface PageFit {
	/** The page's width over the view's. */
	scale: number;
	/** How much of the page (fraction of its width) lies left of the view. */
	start: number;
}

export const WHOLE_PAGE: PageFit = { scale: 1, start: 0 };
const MAX_SCALE = 1.25;
/** Room kept beside the content, of the page's width. */
const PAD = 0.022;

export const union = (a: Extent | undefined, b: Extent | undefined): Extent | undefined =>
	a && b ? { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right) } : a ?? b;

/** The content's extent from rectangles [x1, x2] in page units; slivers and what lies outside the page aside. */
export function extentOf(spans: readonly (readonly [number, number])[], pageWidth: number): Extent | undefined {
	let out: Extent | undefined;
	for (const [x1, x2] of spans) {
		if (!(pageWidth > 0) || !(x2 > x1) || x2 <= 0 || x1 >= pageWidth) continue;
		out = union(out, { left: Math.max(0, x1 / pageWidth), right: Math.min(1, x2 / pageWidth) });
	}
	return out;
}

export function fitTo(extent: Extent | undefined): PageFit {
	if (!extent || extent.right - extent.left < 0.3) return WHOLE_PAGE;
	const left = Math.max(0, extent.left - PAD), right = Math.min(1, extent.right + PAD);
	const scale = Math.min(MAX_SCALE, 1 / (right - left));
	if (scale < 1.04) return WHOLE_PAGE;
	const seen = 1 / scale;
	return { scale, start: Math.min(1 - seen, Math.max(0, (left + right) / 2 - seen / 2)) };
}

/** The paper's fit for a page, or a wider one when the page's own content would be cut. */
export function fitForPage(paper: Extent | undefined, page: Extent | undefined): PageFit {
	const fit = fitTo(paper);
	if (!page || fit === WHOLE_PAGE) return fit;
	const cut = page.left < fit.start - 0.002 || page.right > fit.start + 1 / fit.scale + 0.002;
	return cut ? fitTo(union(paper, page)) : fit;
}
