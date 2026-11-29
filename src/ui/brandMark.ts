/**
 * The PaperMirror mark in miniature (16px grid), shared by the reader
 * toolbar's 对照翻译 button and the pane's brand mark so the two cannot drift
 * apart. Same shapes as assets/icons/icon.svg divided by 8; at 16px the spine
 * shading and the last line of each page are dropped, and the linked row (amber
 * on the original, joined across the spine by a dot) is kept.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

type Shape = [name: string, attrs: Record<string, string>];

/** Shapes drawn after the gradient definition; `{grad}` is the gradient id. */
export const BRAND_MARK_SHAPES: readonly Shape[] = [
	// Left page: the original
	['path', { d: 'M8 2.75H3.75A1.75 1.75 0 0 0 2 4.5v7.25a1.75 1.75 0 0 0 1.75 1.75H8Z', fill: '#f7f8fa', stroke: 'rgba(0,0,0,.24)', 'stroke-width': '.6' }],
	// Right page: the translation
	['path', { d: 'M8 2.75h4.25A1.75 1.75 0 0 1 14 4.5v7.25a1.75 1.75 0 0 1-1.75 1.75H8Z', fill: 'url(#{grad})' }],
	// Original: heading, a line, the linked row
	['rect', { x: '3.25', y: '4.5', width: '3', height: '1.13', rx: '.56', fill: '#1c1e24' }],
	['rect', { x: '3.25', y: '6.75', width: '3.5', height: '.88', rx: '.44', fill: '#9096a0' }],
	['rect', { x: '3.25', y: '8.63', width: '3.5', height: '1.13', rx: '.56', fill: '#f2a93b' }],
	// Translation, row for row
	['rect', { x: '9.25', y: '4.5', width: '3', height: '1.13', rx: '.56', fill: '#ffffff' }],
	['rect', { x: '9.25', y: '6.75', width: '3.5', height: '.88', rx: '.44', fill: 'rgba(255,255,255,.7)' }],
	['rect', { x: '9.25', y: '8.63', width: '3.5', height: '1.13', rx: '.56', fill: '#ffffff' }],
	// The link across the spine
	['circle', { cx: '8', cy: '9.19', r: '.95', fill: '#f2a93b', stroke: '#ffffff', 'stroke-width': '.4' }]
];

/**
 * Build the 16px mark as an <svg>. `gradientId` must be unique in the
 * document (the toolbar and the pane each pass their own).
 */
export function createBrandMark(doc: Document, gradientId: string): SVGElement {
	const node = (name: string, attrs: Record<string, string>): Element => {
		const el = doc.createElementNS(SVG_NS, name);
		for (const [k, v] of Object.entries(attrs)) {
			el.setAttribute(k, v.replace('{grad}', gradientId));
		}
		return el;
	};
	const svg = node('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }) as SVGElement;
	const defs = node('defs', {});
	const grad = node('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' });
	grad.appendChild(node('stop', { offset: '0', 'stop-color': '#8f9ff4' }));
	grad.appendChild(node('stop', { offset: '1', 'stop-color': '#6a5fe6' }));
	defs.appendChild(grad);
	svg.appendChild(defs);
	for (const [name, attrs] of BRAND_MARK_SHAPES) svg.appendChild(node(name, attrs));
	return svg;
}
