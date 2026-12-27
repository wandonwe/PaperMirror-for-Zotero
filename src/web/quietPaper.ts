/**
 * DuoLeaf 0.2: the quiet paper (dark). The page's ink and paper are turned over by a CSS filter (reader.html); its
 * figures are not: over each lies a copy of the page's own pixels, below the translation. A figure is a picture in
 * the PDF, a drawing (articleView's pictures) with colour in it, or a coloured part of the page that is no text
 * (areas filled in, which leave no lines to find). A drawing in black alone is turned over with the text.
 */
import { articleOf, type PageSource, type PdfBox } from './article';

/** What a page's figures may be: `picture` — known to be one; otherwise only if it has colour. */
export interface FigureBox {
	box: PdfBox;
	picture: boolean;
}

const TABLE = /^\s*(?:table|tab\.|表)\s*[\dIVX]/iu;

export interface PageFigures {
	boxes: FigureBox[];
	/** The lines of its text, for what the colours of a page are the colours of. */
	text: PdfBox[];
	/** Those of its paragraphs and tables: no figure reaches over them. */
	prose: PdfBox[];
	/** Short words outside those: a figure that has part of one has all of it. */
	labels: PdfBox[];
}

const area = (b: PdfBox): number => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const shared = (a: PdfBox, b: PdfBox): number => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
const upright = (b: PdfBox): PdfBox => [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];

/** The figures of every page. */
export function figuresOf(pages: readonly PageSource[]): PageFigures[] {
	const read = articleOf(pages);
	return pages.map((page, i) => {
		const sheet = page.width * page.height;
		const lines = (b: PageSource['blocks'][number]): PdfBox[] => (b.lineRectsPdf ?? []).map(r => upright(r as PdfBox));
		const prose = page.blocks.filter(b => b.type === 'paragraph' && b.tableRow === undefined && b.sourceText.length >= 80).map(lines);
		// A table is text, its title and coloured rows too.
		const cells = page.blocks.filter(b => b.tableRow !== undefined || b.type === 'table' || TABLE.test(b.sourceText)).flatMap(lines);
		// The scan or the tint behind a page, and a panel text is set on, are paper.
		const images = page.images.map(upright).filter(r =>
			r[2] - r[0] > 12 && r[3] - r[1] > 12 && area(r) < sheet * 0.9 && !prose.some(p => p.filter(l => shared(l, r) > area(l) * 0.5).length > p.length / 2)
		);
		const article = read[i]!;
		const drawings = article.whole ?
			[] :
			article.items.flatMap(item => (item.kind === 'picture' ? [item.box] : [])).filter(b =>
				area(b) < sheet * 0.9 && !cells.some(c => shared(c, b) > area(c) * 0.5)
			);
		const out: FigureBox[] = drawings.map(box => ({ box, picture: images.reduce((n, r) => n + shared(r, box), 0) > area(box) * 0.2 }));
		for (const r of images) if (!drawings.some((d, k) => out[k]!.picture && shared(d, r) > area(r) * 0.9)) out.push({ box: r, picture: true });
		const text = page.blocks.filter(b => b.sourceText.length >= 40 || b.type === 'heading' || b.type === 'title' || b.tableRow !== undefined).flatMap(
			lines
		);
		return {
			boxes: out,
			text,
			prose: [...prose.flat(), ...cells],
			labels: page.runs.filter(r => r.text.trim().length > 0 && r.text.trim().length <= 14).map(r => upright(r.rect))
		};
	});
}

/** Clearly not grey. */
const coloured = (p: ArrayLike<number>, i: number): boolean => Math.max(p[i]!, p[i + 1]!, p[i + 2]!) - Math.min(p[i]!, p[i + 1]!, p[i + 2]!) > 48;

/** Whether the pixels (RGBA) hold colour: three in a thousand. A curve in colour is that thin. */
export function hasColour(pixels: ArrayLike<number>): boolean {
	let n = 0;
	for (let i = 0; i < pixels.length; i += 4) if (coloured(pixels, i)) n++;
	return n * 4 > pixels.length * 0.003;
}

/** Tiles of so many pixels a side; a part of a page is at least three wide and three high. */
const TILE = 4;

/** The parts of a page (RGBA, `width` px wide) filled with colour, in its pixels; tiles that touch belong together. */
export function colouredParts(pixels: ArrayLike<number>, width: number): PdfBox[] {
	const height = pixels.length / 4 / width, w = Math.floor(width / TILE), h = Math.floor(height / TILE);
	const on = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			let n = 0;
			for (let i = 0; i < TILE * TILE; i++) if (coloured(pixels, ((y * TILE + (i >> 2)) * width + x * TILE + (i & 3)) * 4)) n++;
			on[y * w + x] = n >= 6 ? 1 : 0;
		}
	}
	const out: PdfBox[] = [];
	for (let start = 0; start < on.length; start++) {
		if (on[start] !== 1) continue;
		on[start] = 2;
		const todo = [start];
		let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
		while (todo.length) {
			const at = todo.pop()!, x = at % w, y = (at - x) / w;
			n++;
			[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)];
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const next = (y + dy) * w + x + dx;
					if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || on[next] !== 1) continue;
					on[next] = 2;
					todo.push(next);
				}
			}
		}
		if (x1 - x0 >= 3 && y1 - y0 >= 3 && n > (x1 - x0) * (y1 - y0) * 0.15) {
			out.push([(x0 - 0.5) * TILE, (y0 - 0.5) * TILE, (x1 + 0.5) * TILE, (y1 + 0.5) * TILE]);
		}
	}
	return out;
}

/** An area of the canvas, small and in its own colours. */
function sample(canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number, scale: number): { data: Uint8ClampedArray; width: number } {
	const small = canvas.ownerDocument.createElement('canvas');
	small.width = Math.max(1, Math.round(w * scale));
	small.height = Math.max(1, Math.round(h * scale));
	const g = small.getContext('2d', { willReadFrequently: true })!;
	g.imageSmoothingEnabled = false;
	g.drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
	const out = { data: g.getImageData(0, 0, small.width, small.height).data, width: small.width };
	small.width = small.height = 0;
	return out;
}

/** Boxes that touch are one figure (its panels, axes and words), unless that takes in text beside them. */
export function joined(boxes: readonly PdfBox[], text: readonly PdfBox[], reach: number): PdfBox[] {
	const out = [...boxes], covered = (b: PdfBox): number => text.reduce((n, t) => n + shared(t, b), 0);
	for (let again = true; again;) {
		again = false;
		for (let i = 0; i < out.length; i++) {
			for (let j = out.length - 1; j > i; j--) {
				const a = out[i]!, b = out[j]!;
				if (a[0] > b[2] + reach || b[0] > a[2] + reach || a[1] > b[3] + reach || b[1] > a[3] + reach) continue;
				const both: PdfBox = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
				if (covered(both) > covered(a) + covered(b) + area(both) * 0.01) continue;
				out[i] = both;
				out.splice(j, 1);
				again = true;
			}
		}
	}
	return out;
}

/** A figure with the words at its edge in full (a scale's numbers), if they are not the text's. */
export function withLabels(box: PdfBox, labels: readonly PdfBox[], prose: readonly PdfBox[]): PdfBox {
	const out: PdfBox = [...box];
	for (const l of labels) {
		if (shared(l, box) <= 0 || prose.some(p => shared(p, l) > area(l) * 0.5)) continue;
		const h = (l[3] - l[1]) * 0.2;
		[out[0], out[1], out[2], out[3]] = [Math.min(out[0], l[0] - h), Math.min(out[1], l[1] - h), Math.max(out[2], l[2] + h), Math.max(out[3], l[3] + h)];
	}
	return out;
}

/**
 * Lays the figures of a drawn page over it, in the page's own pixels, and over the copy of it under its translation
 * (.pm-repage). `at`: a PDF box in CSS px of the page.
 */
export function shieldFigures(canvas: HTMLCanvasElement, page: PageFigures, cssWidth: number, at: (box: PdfBox) => PdfBox): HTMLCanvasElement[] {
	unshield(canvas.parentElement);
	const under = canvas.parentElement?.querySelector<HTMLElement>('.pm-repage-canvas');
	const k = canvas.width / cssWidth, doc = canvas.ownerDocument, scale = Math.min(1, 320 / canvas.width);
	const pixels = (b: PdfBox): PdfBox => upright(at(b)).map(v => v * k) as PdfBox;
	const boxes = page.boxes.flatMap(({ box, picture }) => {
		const [x0, y0, x1, y1] = pixels(box);
		if (x1 - x0 < 4 || y1 - y0 < 4) return [];
		return picture || hasColour(sample(canvas, x0, y0, x1 - x0, y1 - y0, Math.min(1, 320 / Math.max(x1 - x0, y1 - y0))).data)
			? [[x0, y0, x1, y1] as PdfBox]
			: [];
	});
	const text = page.text.map(pixels), whole = sample(canvas, 0, 0, canvas.width, canvas.height, scale);
	for (const part of colouredParts(whole.data, whole.width)) {
		const box = part.map(v => v / scale) as PdfBox;
		// A panel or a heading in colour is text; what lies in a figure already is there.
		if (text.reduce((n, t) => n + shared(t, box), 0) > area(box) * 0.12 || boxes.some(b => shared(b, box) > area(box) * 0.9)) continue;
		boxes.push(box);
	}
	const out: HTMLCanvasElement[] = [], prose = page.prose.map(pixels), labels = page.labels.map(pixels);
	for (const r of joined(boxes, prose, 10 * k).map(b => withLabels(b, labels, prose))) {
		// Whole pixels of the page, so that nothing is drawn anew.
		const x = Math.max(0, Math.floor(r[0])), y = Math.max(0, Math.floor(r[1]));
		const w = Math.min(canvas.width, Math.ceil(r[2])) - x, h = Math.min(canvas.height, Math.ceil(r[3])) - y;
		// A tab at the edge of the page, a coloured rule.
		if (w < 14 * k || h < 14 * k) continue;
		for (const place of [canvas, under]) {
			if (!place) continue;
			const copy = doc.createElement('canvas');
			copy.className = 'pm-figure-shield';
			copy.width = w;
			copy.height = h;
			copy.style.cssText = `position:absolute;left:${x / k}px;top:${y / k}px;width:${w / k}px;height:${h / k}px;pointer-events:none`;
			copy.getContext('2d')!.drawImage(canvas, x, y, w, h, 0, 0, w, h);
			place.after(copy);
			out.push(copy);
		}
	}
	return out;
}

export function unshield(page: Element | null | undefined): void {
	for (const c of page?.querySelectorAll<HTMLCanvasElement>('.pm-figure-shield') ?? []) {
		c.width = c.height = 0; // its pixels go at once (WebKit)
		c.remove();
	}
}
