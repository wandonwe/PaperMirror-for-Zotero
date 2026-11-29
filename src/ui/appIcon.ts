/**
 * The PaperMirror app icon (A + 文) for in-app use at toolbar size, in a light
 * and a dark appearance. Both are inserted; CSS shows the one matching
 * `prefers-color-scheme`, so the icon follows the system / Zotero theme the
 * moment it changes, without re-rendering.
 *
 * The SVGs are our own assets (assets/icons), parsed with DOMParser — never
 * innerHTML. Their ids (gradients, clip paths, filters) are prefixed per
 * appearance so the two copies in one document cannot resolve each other's
 * references.
 */
// Light mode uses the toolbar variant: the app icon's white tile has too little
// contrast against Zotero's light toolbar (5.2.1 on-device).
import iconLight from '../../assets/icons/icon-toolbar-light.svg';
import iconDark from '../../assets/icons/icon-dark.svg';

export const APP_ICON_CLASS = 'pm-app-icon';

/** Rewrite every id and every reference to it with `prefix-`. */
export function prefixSvgIds(source: string, prefix: string): string {
	const ids = new Set([...source.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]!));
	let out = source;
	for (const id of ids) {
		const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		out = out.replace(new RegExp(`\\bid="${esc}"`, 'g'), `id="${prefix}-${id}"`).replace(new RegExp(`url\\(#${esc}\\)`, 'g'), `url(#${prefix}-${id})`)
			.replace(new RegExp(`href="#${esc}"`, 'g'), `href="#${prefix}-${id}"`);
	}
	return out;
}

/**
 * Parse one appearance into an <svg> element of `doc`, or null when the
 * document has no DOMParser (the caller then keeps its fallback glyph).
 */
function parseIcon(doc: Document, source: string, appearance: 'light' | 'dark', prefix: string): Element | null {
	const win = doc.defaultView as (Window & { DOMParser?: typeof DOMParser }) | null;
	const Parser = win?.DOMParser ?? (globalThis as { DOMParser?: typeof DOMParser }).DOMParser;
	if (!Parser) return null;
	const parsed = new Parser().parseFromString(prefixSvgIds(source, `${prefix}-${appearance}`), 'image/svg+xml');
	const root = parsed.documentElement;
	if (!root || root.nodeName.toLowerCase() !== 'svg') return null;
	const svg = doc.importNode(root, true) as Element;
	svg.setAttribute('class', `${APP_ICON_CLASS} ${APP_ICON_CLASS}--${appearance}`);
	svg.setAttribute('aria-hidden', 'true');
	svg.removeAttribute('width');
	svg.removeAttribute('height');
	return svg;
}

/**
 * Both appearances, light first. Empty when they cannot be parsed. `prefix`
 * must be unique among app icons in the same document.
 */
export function createAppIcons(doc: Document, prefix: string): Element[] {
	try {
		const light = parseIcon(doc, iconLight, 'light', prefix);
		const dark = parseIcon(doc, iconDark, 'dark', prefix);
		return light && dark ? [light, dark] : [];
	}
	catch {
		return [];
	}
}

/** CSS that shows the appearance matching the theme; scope it under `selector`. */
export function appIconCss(selector: string): string {
	return `${selector} .${APP_ICON_CLASS}--dark { display: none; }
@media (prefers-color-scheme: dark) {
	${selector} .${APP_ICON_CLASS}--light { display: none; }
	${selector} .${APP_ICON_CLASS}--dark { display: block; }
}`;
}
