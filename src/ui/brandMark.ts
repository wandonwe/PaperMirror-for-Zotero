/**
 * The PaperMirror toolbar glyph (16px), shared by the reader toolbar's 对照翻译
 * button and the pane's brand mark.
 *
 * Native toolbars do not shrink a full-colour app icon: they use a monochrome
 * SF Symbols-style template glyph that takes the surrounding text colour, so it
 * follows light and dark mode. This one is a page split in two columns, each
 * with lines of text: the original and its translation side by side. The full
 * app icon lives in assets/icons/icon.svg.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

type Shape = [name: string, attrs: Record<string, string>];

/** Drawn with `stroke: currentColor`, no fill. */
export const BRAND_MARK_SHAPES: readonly Shape[] = [
	['rect', { x: '1.8', y: '2.8', width: '12.4', height: '10.4', rx: '2.2' }],
	['path', { d: 'M8 2.8v10.4' }],
	['path', { d: 'M3.9 6h2.2M3.9 8h2.2M3.9 10h1.4M9.9 6h2.2M9.9 8h2.2M9.9 10h1.4' }]
];

/** Build the 16px glyph as an <svg> that inherits the current text colour. */
export function createBrandMark(doc: Document): SVGElement {
	const node = (name: string, attrs: Record<string, string>): Element => {
		const el = doc.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) {
			el.setAttribute(k, v);
		}
		return el;
	};
	const svg = node('svg', {
		viewBox: '0 0 16 16',
		'aria-hidden': 'true',
		fill: 'none',
		stroke: 'currentColor',
		'stroke-width': '1.1',
		'stroke-linecap': 'round',
		'stroke-linejoin': 'round'
	}) as SVGElement;
	for (const [name, attrs] of BRAND_MARK_SHAPES) svg.appendChild(node(name, attrs));
	return svg;
}
