/**
 * TRACE 6.0 (iOS M0.5, part 2): block edges on whole device pixels.
 *
 * A line-start or line-end glyph whose box sits at a fractional device x can
 * be cut by the clip edge, which is drawn on whole device pixels: measured in
 * WebKit and Firefox on macOS (scripts/side-probe.mjs), 18 and 5-12 of 160
 * glyph / position samples were cut, none with the box on the device grid. So
 * where the page asks for it, each block's left and right edges move inward to
 * the next device pixel (a block never grows; it loses less than one device
 * pixel). Asked for by the iOS stylesheet (src/web/ios.css) only, through
 * `--pm-snap-device-x: 1` on the root; Zotero keeps its layout as it is.
 *
 * Boxes are page-relative, so this assumes the page itself sits on the device
 * grid; the iOS shell places pages so.
 */
import type { PixelBox } from './translatedPageView';

export const SNAP_PROPERTY = '--pm-snap-device-x';

/** The device pixel ratio to snap block edges to, or 0 when the page does not ask for it. */
export function deviceSnapRatio(doc: Document): number {
	try {
		const win = doc.defaultView;
		const root = doc.documentElement;
		if (!win || !root || typeof win.getComputedStyle !== 'function') return 0;
		if (win.getComputedStyle(root).getPropertyValue(SNAP_PROPERTY).trim() !== '1') return 0;
		const ratio = win.devicePixelRatio;
		return Number.isFinite(ratio) && ratio > 0 ? ratio : 0;
	} catch {
		return 0;
	}
}

/** The box with its left and right edges moved inward to whole device pixels (pure). */
export function snapBoxInward<T extends PixelBox>(box: T, ratio: number): T {
	if (!(ratio > 0)) return box;
	const eps = 1e-6;
	const left = Math.ceil(box.left * ratio - eps) / ratio;
	const right = Math.floor((box.left + box.width) * ratio + eps) / ratio;
	// A box narrower than a device pixel stays as it is.
	return right > left ? { ...box, left, width: right - left } : box;
}

/** TRACE 6.0 (iOS M0.5): attribute and property for the one-device-pixel room left of the text (ios.css). */
export const GUTTER_ATTR = 'data-pm-gutter';
export const GUTTER_PROPERTY = '--pm-gutter';

/**
 * The box one device pixel wider on the left, or undefined where the page edge
 * leaves no room (pure). With padding of that pixel (ios.css), the text stays
 * where it was and a line-start glyph's ink reaching up to a device pixel past
 * its origin is not cut: WebKit paints those a little past where the canvas
 * measures them (gate, dpr 3).
 */
export function withLeftGutter<T extends PixelBox>(box: T, ratio: number): T | undefined {
	if (!(ratio > 0)) return undefined;
	const gutter = 1 / ratio;
	return box.left - gutter >= -1e-6 ? { ...box, left: Math.max(0, box.left - gutter), width: box.width + gutter } : undefined;
}
