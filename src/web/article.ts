/**
 * TRACE 6.0 (iOS reading view) · a paper set in one column: its running text
 * and captions as text, in reading order; everything else — figures, tables,
 * formulas, whatever the pipeline did not take for text — cut out of the page
 * as it is printed. Every run of the page is in one or the other: what is not
 * read as text is shown (`articleAudit` counts it).
 */
import type { SourceBlock } from '../types/models';
import type { DropRecord } from '../reader/spanProvenance';
import { type Box, isBrokenUp, isRunningText, readingOrderOf, runningHeads, startBox } from './articleOrder';

export type PdfBox = [number, number, number, number];

export interface PageSource {
	blocks: readonly SourceBlock[];
	/** The page's text runs as extracted; a block's `sourceSpanIds` are their indices. */
	runs: readonly { text: string; rect: PdfBox }[];
	images: readonly PdfBox[];
	/** Painted lines. */
	edges: readonly PdfBox[];
	drops: readonly DropRecord[];
	/** In points. */
	width: number;
	height: number;
	/** The page's lower left corner (some pages are cut out of a larger sheet). */
	origin?: readonly [number, number];
}

export type ArticleItem =
	| { kind: 'text'; id: string; type: SourceBlock['type']; reference?: boolean; /** Goes on in mid-sentence from this block. */ joins?: string }
	/** Part of the page, in PDF points (lower left origin). */
	| { kind: 'picture'; box: PdfBox };

export interface ArticlePage {
	/** Shown as printed: the page was not understood well enough to be set anew. */
	whole: boolean;
	items: ArticleItem[];
	/** Runs left out on purpose: running heads, page numbers, a publisher's notice in the margin. */
	aside: ReadonlySet<number>;
}

const boxOf = (r: readonly number[]): Box => ({ left: r[0]!, right: r[2]!, top: -r[3]!, bottom: -r[1]! });
const pdfOf = (b: Box): PdfBox => [b.left, -b.bottom, b.right, -b.top];
const area = (b: Box): number => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
const shared = (a: Box, b: Box): number =>
	Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const around = (a: Box, b: Box): Box => ({
	left: Math.min(a.left, b.left),
	right: Math.max(a.right, b.right),
	top: Math.min(a.top, b.top),
	bottom: Math.max(a.bottom, b.bottom)
});
const near = (a: Box, b: Box, dx: number, dy: number): boolean =>
	a.left <= b.right + dx && b.left <= a.right + dx && a.top <= b.bottom + dy && b.top <= a.bottom + dy;
/** The lines of a block, or its box. */
const linesOf = (b: SourceBlock): Box[] => {
	const lines = (b.lineRectsPdf ?? []).filter(r => r[2] > r[0] && r[3] > r[1]).map(boxOf);
	if (lines.length) return lines;
	const one = startBox(b);
	return one ? [one] : [];
};

/** Left out on purpose, and not missed: what is not part of the paper's content. */
const NOT_CONTENT: ReadonlySet<DropRecord['reason']> = new Set(['collapsed-copy', 'watermark', 'sideways', 'decorative-rule', 'boilerplate']);
/** Room between the parts of one figure or table, points. */
const REACH_X = 14, REACH_Y = 11;
const FIGURE = /^\s*(?:fig(?:ure)?s?|图|圖|scheme|chart)\.?\s*\d/iu;

interface Part {
	box: Box;
	/** A picture or a drawn line, not a letter. */
	drawn: boolean;
	/** Characters in it. */
	chars: number;
}

/** Parts that stand together, as one — unless that would take in text that stands between them. */
function clusters(parts: readonly Part[], lines: readonly Box[]): Part[] {
	// A chart may be drawn with thousands of strokes: those of one spot count once.
	const seen = new Map<string, Part>(), out: Part[] = [];
	for (const p of parts) {
		const spot = p.drawn ? [p.box.left, p.box.right, p.box.top, p.box.bottom].map(v => Math.round(v / 8)).join() : '';
		const same = spot ? seen.get(spot) : undefined;
		if (same) same.box = around(same.box, p.box);
		else {
			const copy = { ...p, box: { ...p.box } };
			out.push(copy);
			if (spot) seen.set(spot, copy);
		}
	}
	const covered = (box: Box): number => lines.reduce((n, l) => n + shared(l, box), 0);
	const apart = new Set<string>();
	for (let merged = true; merged;) {
		merged = false;
		for (let i = 0; i < out.length; i++) {
			for (let j = out.length - 1; j > i; j--) {
				const a = out[i]!, b = out[j]!;
				if (!near(a.box, b.box, REACH_X, REACH_Y)) continue;
				const box = around(a.box, b.box), key = `${Object.values(a.box)}|${Object.values(b.box)}`;
				if (apart.has(key)) continue;
				if (covered(box) > covered(a.box) + covered(b.box) + 30) {
					apart.add(key);
					continue;
				}
				out[i] = { box, drawn: a.drawn || b.drawn, chars: a.chars + b.chars };
				out.splice(j, 1);
				merged = true;
			}
		}
	}
	return out;
}

/** A formula and its number at the end of the line, the parts of one line of formulas: one picture. */
function rows(parts: Part[], lines: readonly Box[]): Part[] {
	const out = [...parts].sort((a, b) => a.box.left - b.box.left);
	for (let i = 0; i < out.length; i++) {
		for (let j = out.length - 1; j > i; j--) {
			const a = out[i]!.box, b = out[j]!.box, low = Math.min(a.bottom - a.top, b.bottom - b.top);
			if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < low * 0.6 || Math.max(a.bottom - a.top, b.bottom - b.top) > 60) continue;
			const box = around(a, b);
			if (lines.some(l => shared(l, box) > shared(l, a) + shared(l, b) + 4)) continue;
			out[i] = { box, drawn: out[i]!.drawn || out[j]!.drawn, chars: out[i]!.chars + out[j]!.chars };
			out.splice(j, 1);
			j = out.length;
		}
	}
	return out;
}

export function articlePage(page: PageSource, heads: ReadonlySet<string>): ArticlePage {
	const { blocks, runs, width, height } = page, [ox, oy] = page.origin ?? [0, 0];
	const sheet: Box = { left: ox, right: ox + width, top: -(oy + height), bottom: -oy };
	const aside = new Set<number>();
	const whole: ArticlePage = { whole: true, items: [{ kind: 'picture', box: pdfOf(sheet) }], aside };
	const dropped = new Map(page.drops.map(d => [d.sid, d.reason]));
	for (const b of blocks) if (heads.has(b.id)) { for (const i of b.sourceSpanIds ?? []) aside.add(i); }
	const candidates = blocks.filter(b =>
		!heads.has(b.id) && b.lineRectsPdf?.length &&
		(isRunningText(b) || (b.type === 'caption' && b.tableRow === undefined && !b.textTurn && b.sourceText.trim().length > 0))
	);
	if (!candidates.length || isBrokenUp(candidates)) return whole;
	const drawn: Part[] = [];
	for (const r of page.images) {
		const box = boxOf(r);
		// A picture behind the whole page is its paper.
		if (box.right - box.left > 12 && box.bottom - box.top > 12 && area(box) < area(sheet) * 0.8) drawn.push({ box, drawn: true, chars: 0 });
	}
	for (const r of page.edges) {
		const box = boxOf([Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]);
		// The rules at the head and foot of the page, and a line down its whole length, belong to its design.
		const tall = box.bottom - box.top > height * 0.7, edge = box.bottom < sheet.top + height * 0.08 || box.top > sheet.bottom - height * 0.07;
		if (!tall && !edge) drawn.push({ box, drawn: true, chars: 0 });
	}
	// The page's own head and foot; a number alone above or below all of the text is the page's.
	const standing = candidates.flatMap(linesOf), first = Math.min(...standing.map(l => l.top)), end = Math.max(...standing.map(l => l.bottom));
	runs.forEach((r, i) => {
		const box = boxOf(r.rect), number = /^\s*(?:page\s*)?(?:\d{1,4}|[ivxlc]{1,6})\s*$/i.test(r.text);
		if (NOT_CONTENT.has(dropped.get(i)!) || box.bottom < sheet.top + height * 0.05 || box.top > sheet.bottom - height * 0.05) aside.add(i);
		else if (number && ((box.bottom < first && box.bottom < sheet.top + height * 0.15) || (box.top > end && box.top > sheet.bottom - height * 0.15))) {
			aside.add(i);
		}
	});
	/** Everything not taken for text, together; `text`: the blocks that are. */
	const left = (text: readonly SourceBlock[]): Part[] => {
		const taken = new Set(text.flatMap(b => b.sourceSpanIds ?? []));
		const parts = [...drawn];
		runs.forEach((r, i) => {
			if (taken.has(i) || aside.has(i) || !r.text.trim()) return;
			const box = boxOf(r.rect);
			parts.push({ box, drawn: false, chars: r.text.trim().length });
		});
		return parts;
	};
	const apart = (text: readonly SourceBlock[]): Part[] => {
		const lines = text.flatMap(linesOf);
		// A line under a heading, a bar behind it: with the text, not a picture. A run in the middle of a line of text (a symbol) stays with its paragraph.
		const parts = left(text).filter(p => {
			const flat = Math.min(p.box.right - p.box.left, p.box.bottom - p.box.top) < 3;
			return !lines.some(l => shared(l, p.box) > area(p.box) * 0.6 || (p.drawn && flat && near(l, p.box, 2, 3)));
		});
		return clusters(parts, lines).filter(c => c.chars > 0 || (c.box.right - c.box.left > 24 && c.box.bottom - c.box.top > 24));
	};
	// Words inside a figure or a table were taken for paragraphs: back into the picture they stand in.
	let text = [...candidates];
	for (let round = 0; round < 4; round++) {
		const pictures = apart(text).filter(c => c.drawn || c.chars > 12);
		const kept = text.filter(b => {
			const box = startBox(b);
			if (!box) return false;
			const lines = linesOf(b).length;
			return !pictures.some(c => {
				const inside = shared(c.box, box) / Math.max(1, area(box));
				if (b.type === 'caption') return false;
				return inside > 0.7 && (lines <= 3 || b.sourceText.length < 90) && area(c.box) > area(box) * 1.5;
			});
		});
		if (kept.length === text.length) break;
		text = kept;
	}
	if (!text.length) return whole;
	const placed = text.flatMap(b => {
		const box = startBox(b);
		return box ? [{ b, box }] : [];
	});
	const lines = text.flatMap(linesOf);
	const pictures = rows(apart(text), lines).map(c => {
		// The curves of a chart are not among the parts, only its axes and words: up to the text around it.
		const box = { ...c.box };
		const caption = placed.find(p =>
			p.b.type === 'caption' && FIGURE.test(p.b.sourceText) && p.box.top >= c.box.bottom - 6 && p.box.top - c.box.bottom < 60 &&
			p.box.left < c.box.right && p.box.right > c.box.left
		);
		if (caption) box.bottom = Math.max(box.bottom, caption.box.top - 1);
		for (const side of ['left', 'right', 'top', 'bottom'] as const) {
			const out = side === 'left' || side === 'top' ? -1 : 1;
			for (let step = 0; step < 5; step++) {
				const next = { ...box, [side]: box[side] + out };
				if (lines.some(l => shared(l, next) > shared(l, box) + 0.01)) break;
				box[side] = next[side];
			}
		}
		return {
			left: Math.max(sheet.left, box.left),
			right: Math.min(sheet.right, box.right),
			top: Math.max(sheet.top, box.top),
			bottom: Math.min(sheet.bottom, box.bottom)
		};
	});
	// More of the page in pictures that overlap its text than beside it: shown as it is.
	const clash = pictures.reduce((n, p) => n + lines.reduce((m, l) => m + shared(l, p), 0), 0), written = lines.reduce((n, l) => n + area(l), 0);
	if (clash > written * 0.3) return whole;
	const boxes = [...placed.map(p => p.box), ...pictures];
	const items = readingOrderOf(boxes).map((i): ArticleItem => {
		if (i >= placed.length) return { kind: 'picture', box: pdfOf(pictures[i - placed.length]!) };
		const { b } = placed[i]!;
		return { kind: 'text', id: b.id, type: b.type, ...(b.isReference ? { reference: true } : {}) };
	});
	return { whole: false, items, aside };
}

/** The whole paper. `links`: sentences that go on in another block (sourceContinuity). */
export function articleOf(pages: readonly PageSource[], links: readonly (readonly [string, string])[] = []): ArticlePage[] {
	const heads = runningHeads(pages.map(p => p.blocks), pages.map(p => p.height));
	const from = new Map(links.map(([a, b]) => [b, a]));
	const out = pages.map((p, i) => articlePage(p, heads[i]!));
	const read = new Set<string>();
	for (const page of out) {
		for (let i = 0; i < page.items.length; i++) {
			const item = page.items[i]!;
			if (item.kind !== 'text' || item.type === 'caption') continue;
			const first = from.get(item.id);
			read.add(item.id);
			if (first === undefined || !read.has(first)) continue;
			item.joins = first;
			// A figure at the head of the column stands between the two halves of a sentence: after them.
			let k = i;
			while (k > 0 && (page.items[k - 1]!.kind === 'picture' || (page.items[k - 1] as { type: string }).type === 'caption')) k--;
			if (k > 0 && k < i && (page.items[k - 1] as { id: string }).id === first) {
				page.items.splice(i, 1);
				page.items.splice(k, 0, item);
			}
		}
	}
	return out;
}

/** Characters of a page by where the reader finds them. */
export function articleAudit(page: PageSource, article: ArticlePage): { text: number; pictures: number; lost: number; aside: number } {
	const byId = new Map(page.blocks.map(b => [b.id, b]));
	const taken = new Set(article.items.flatMap(i => (i.kind === 'text' ? byId.get(i.id)?.sourceSpanIds ?? [] : [])));
	const boxes = article.items.flatMap(i => (i.kind === 'picture' ? [boxOf(i.box)] : []));
	const out = { text: 0, pictures: 0, lost: 0, aside: 0 };
	page.runs.forEach((r, i) => {
		const n = r.text.replace(/\s/g, '').length, box = boxOf(r.rect);
		if (taken.has(i)) out.text += n;
		else if (boxes.some(b => shared(b, box) >= area(box) * 0.5)) out.pictures += n;
		else if (article.aside.has(i)) out.aside += n;
		else out.lost += n;
	});
	return out;
}
