/**
 * DuoLeaf 0.2: the paper's figures and tables — their numbers, their captions and where on the page they are — to look
 * at one from anywhere in the paper. A caption is a block that opens with "Fig. 2" or "Table 1" as a caption does;
 * what it is about is what stands next to it that is no text: a figure over its caption, a table under it, or on
 * the other side where nothing is there.
 */
import type { SourceBlock } from '../types/models';
import type { ArticlePage, PageSource, PdfBox } from './article';

export type FigureKind = 'figure' | 'table';

export interface FigureItem {
	/** "figure-2", "table-1", "figure-S3". */
	key: string;
	kind: FigureKind;
	number: string;
	/** 1-based. */
	page: number;
	blockId: string;
	caption: string;
	/** What is shown, PDF space. */
	box: PdfBox;
	/** Down the page, 0 (top) – 1. */
	fraction: number;
}

const NUMBER = /(?:[SAE]\.?\s?)?\d{1,3}|[IVX]{1,5}(?![\p{L}\d])/u.source;
const LABEL = new RegExp(/^\s*(?:[▶►▸■●]\s*)?(fig(?:ure)?s?|table|tab|图|圖|表)\s*\.?\s*/u.source + `(${NUMBER})`, 'iu');
/** "Fig.", "Tables", "图" in running text; another paper's supplement is told apart by what stands before. */
const WORD = /(?:(?<![\p{L}\d])(?:suppl\w*|extended data)\s+|补充)?((?<![\p{L}\d])(?:fig(?:ure)?s?|tables?|tab)|图|圖|表)\s*\.?\s*/u.source;
const JOIN = /\s*(?:,|and|&|to|[-–—]|和|、|至|到)\s*/u.source;

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10 };
/** "II" and "2", "s3" and "S3" are the same. */
function numberOf(raw: string): string {
	const n = raw.replace(/[\s.]/g, '').toUpperCase();
	if (!/^[IVX]+$/.test(n)) return n.replace(/^([SAE]?)0+(?=\d)/, '$1');
	let sum = 0;
	for (let i = 0; i < n.length; i++) sum += (ROMAN[n[i]!]! < (ROMAN[n[i + 1]!] ?? 0) ? -1 : 1) * ROMAN[n[i]!]!;
	return String(sum);
}
const kindOf = (word: string): FigureKind => /^(?:tab|表)/iu.test(word) ? 'table' : 'figure';

/** The figure or table a caption names, if the text opens as one. */
export function captionOf(block: Pick<SourceBlock, 'type' | 'sourceText'>): { kind: FigureKind; number: string; rest: string } | null {
	const text = block.sourceText.trim(), m = LABEL.exec(text);
	if (!m) return null;
	const rest = text.slice(m[0].length);
	// "Figure 2 shows…", "Table 1 and…", "Fig. 2a, b": a sentence about it. "Figure 2.1": a section's own numbering is kept out.
	if (
		/^\s*(?:[a-z]\b)?\s*(?:,|;|\)|and\b|to\b|[-–]\s?\d|\.\d|shows?\b|illustrat|summari[sz]|presents?\b|lists?\b|depicts?\b|displays?\b|demonstrat|provides?\b|describes?\b|gives?\b|reports?\b|compares?\b|contains?\b|details?\b|(?:is|are|was|were|has|have|can|in|of|for|with|as|on|from)\b|显示|所示|列出|给出|为)/iu
			.test(rest)
	) return null;
	// The rest of a table on the next page is told by the first part.
	if (/^\s*[.:]?\s*\(?(?:contin|cont\b|续)/iu.test(rest)) return null;
	if (block.type !== 'caption' && rest.trim() && !/^\s*[.:：|｜—–\-(（]|^\s+[\p{Lu}\p{Lo}(（▶►▸]|^\s*[a-z]?\s*[.:：|]/u.test(rest)) return null;
	return { kind: kindOf(m[1]!), number: numberOf(m[2]!), rest };
}

/** The figures and tables a text speaks of, in its order, each once. */
export function mentionsOf(text: string): string[] {
	const out: string[] = [];
	const each = new RegExp(`${WORD}((?:${NUMBER})[a-h]?(?:${JOIN}(?:${NUMBER})[a-h]?)*)`, 'giu');
	for (const m of text.matchAll(each)) {
		// Another paper's supplement is not among these.
		if (/^(?:suppl|extended|补充)/iu.test(m[0]) && !/[SE]\s?\d/i.test(m[2]!)) continue;
		const kind = kindOf(m[1]!), parts = m[2]!.split(/(\s*(?:,|and|&|to|[-–—]|和|、|至|到)\s*)/iu);
		let before: string | undefined;
		for (let i = 0; i < parts.length; i += 2) {
			const n = numberOf(parts[i]!.replace(/(\d)[a-h]$/iu, '$1'));
			// "Figs. 2–4": the one between too.
			if (before !== undefined && /to|[-–—至到]/iu.test(parts[i - 1]!) && /^\d+$/.test(before) && /^\d+$/.test(n) && +n - +before < 8) {
				for (let k = +before + 1; k < +n; k++) out.push(`${kind}-${k}`);
			}
			out.push(`${kind}-${n}`);
			before = n;
		}
	}
	return [...new Set(out)];
}

const upright = (b: readonly number[]): PdfBox => [Math.min(b[0]!, b[2]!), Math.min(b[1]!, b[3]!), Math.max(b[0]!, b[2]!), Math.max(b[1]!, b[3]!)];
const around = (
	list: readonly PdfBox[]
): PdfBox => [Math.min(...list.map(b => b[0])), Math.min(...list.map(b => b[1])), Math.max(...list.map(b => b[2])), Math.max(...list.map(b => b[3]))];
const across = (a: PdfBox, b: PdfBox): number => Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
const down = (a: PdfBox, b: PdfBox): number => Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
const boxOf = (b: SourceBlock): PdfBox | null => b.lineRectsPdf?.length ? around(b.lineRectsPdf.map(upright)) : null;

/** What belongs to a caption on one side of it: the nearest part, and what follows it without text between. */
function side(caption: PdfBox, parts: readonly PdfBox[], stops: readonly PdfBox[], over: boolean, others: readonly PdfBox[], reachX: number): PdfBox | null {
	const on = parts.filter(p => (over ? p[1] >= caption[3] - 8 : p[3] <= caption[1] + 8));
	const gap = (a: PdfBox, b: PdfBox): number => Math.max(0, over ? b[1] - a[3] : a[1] - b[3]);
	let found: PdfBox | null = null;
	const left = [...on];
	const text = (box: PdfBox, had: PdfBox): boolean => stops.some(s => across(s, box) > 10 && down(s, box) > 4 && !(across(s, had) > 10 && down(s, had) > 4));
	/** Over (under) another caption, or nearer to one on the same line, and not over this one: that one's. */
	const theirs = (p: PdfBox): boolean => {
		const away = (c: PdfBox): number => Math.max(0, -across(p, c));
		return away(caption) > 0 && others.some(o => across(p, o) > (p[2] - p[0]) * 0.4 || (Math.abs(o[3] - caption[3]) < 40 && away(o) < away(caption)));
	};
	for (let reach = 60;;) {
		const from: PdfBox = found ?? caption;
		const next =
			left.filter(p => across(from, p) > Math.min(from[2] - from[0], p[2] - p[0]) * 0.25 && gap(from, p) < reach).sort((a, b) =>
				gap(from, a) - gap(from, b)
			)[0];
		if (!next) break;
		left.splice(left.indexOf(next), 1);
		const both: PdfBox = found ? around([found, next]) : next;
		// Text between them, or beside what would be taken in.
		const y0 = over ? from[3] : next[3], y1 = over ? next[1] : from[1];
		if (stops.some(s => across(s, next) > 10 && s[3] > y0 + 2 && s[1] < y1 - 2)) continue;
		if (found && text(both, found)) continue;
		found = both;
		reach = 28;
		// What stands beside it: the other columns of a table, the panels of a row.
		for (let more = true; more;) {
			more = false;
			for (let i = left.length - 1; i >= 0; i--) {
				const p = left[i]!, wide: PdfBox = around([found, p]);
				if (down(found, p) < Math.min(found[3] - found[1], p[3] - p[1]) * 0.5 || -across(found, p) > reachX || theirs(p) || text(wide, found)) continue;
				found = wide;
				left.splice(i, 1);
				more = true;
			}
		}
	}
	return found;
}

export function figureIndex(pages: readonly PageSource[], articles: readonly ArticlePage[]): FigureItem[] {
	const found = new Map<string, FigureItem & { sure: number }>();
	pages.forEach((page, i) => {
		const blocks = page.blocks, [ox, oy] = page.origin ?? [0, 0];
		const captions = blocks.flatMap((b, k) => {
			const c = captionOf(b), box = boxOf(b);
			// Set as a table's first row: its title all the same (a figure's is not).
			return c && box && (b.tableRow === undefined || c.kind === 'table') ? [{ b, k, c, box }] : [];
		});
		if (!captions.length) return;
		const sheet: PdfBox = [ox, oy, ox + page.width, oy + page.height];
		const prose = blocks.filter(b =>
			b.tableRow === undefined && !captions.some(c => c.b === b) && (b.type === 'paragraph' || b.type === 'list') && b.sourceText.length >= 90
		);
		const stops = [...prose.flatMap(b => (b.lineRectsPdf ?? []).map(upright)), ...captions.map(c => c.box)];
		const article = articles[i]!, area = (b: PdfBox): number => (b[2] - b[0]) * (b[3] - b[1]);
		const pictures = article.whole ? [] : article.items.flatMap(p => (p.kind === 'picture' ? [p.box] : []));
		const images = page.images.map(upright).filter(b => b[2] - b[0] > 20 && b[3] - b[1] > 20 && area(b) < area(sheet) * 0.85);
		// A table's cells, those known to be of one table together.
		const cells = new Map<string, PdfBox[]>();
		for (const b of blocks) {
			const r = boxOf(b);
			if (!r || (b.tableRow === undefined && b.type !== 'table') || captionOf(b)) continue;
			const of = b.tableId ?? b.id;
			cells.set(of, [...(cells.get(of) ?? []), r, ...(b.tableRectPdf ? [upright(b.tableRectPdf)] : [])]);
		}
		const tables = [...cells.values()].map(around);
		const parts = [...pictures, ...images, ...tables].filter(b => b[3] - b[1] > 4);
		for (const { b, k, c, box } of captions) {
			// The label by itself, its title under it.
			let caption = b.sourceText.trim(), whole = box;
			if ((c.rest.match(/\p{L}/gu) ?? []).length < 3) {
				const next = blocks.slice(k + 1, k + 3).find(n => {
					const o = boxOf(n);
					return o && n.tableRow === undefined && across(o, box) > 0 && box[1] - o[3] < 16 && box[1] - o[3] > -4 && !captionOf(n);
				});
				if (next) {
					caption += ` ${next.sourceText.trim()}`;
					whole = around([box, boxOf(next)!]);
				}
			}
			const own = stops.filter(s => !(across(s, whole) > 0 && down(s, whole) > 0));
			const others = captions.filter(o => o.b !== b).map(o => o.box), reachX = c.kind === 'table' ? 130 : 24;
			const first = side(whole, parts, own, c.kind === 'figure', others, reachX);
			const second = first && area(first) > 2500 ? null : side(whole, parts, own, c.kind !== 'figure', others, reachX);
			let part = second && (!first || area(second) > area(first)) ? second : first;
			if (!part) {
				// Beside its caption.
				const beside = parts.filter(p => down(p, whole) > Math.min(p[3] - p[1], whole[3] - whole[1]) * 0.5 && across(p, whole) < 4 && area(p) > 2500);
				part = beside.sort((a, b) => across(b, whole) - across(a, whole))[0] ?? null;
			}
			// A scrap: not it.
			if (part && (area(part) < 2500 || part[3] - part[1] < 24)) part = null;
			let sure = part ? 2 : 0;
			if (!part) {
				// Nothing known to be there: the room between the caption and the text over (under) it.
				const over = c.kind === 'figure', limit = own.filter(s => across(s, whole) > 10 && (over ? s[1] >= whole[3] - 2 : s[3] <= whole[1] + 2));
				const end = over
					? Math.min(sheet[3] - page.height * 0.05, ...limit.map(s => s[1] - 2))
					: Math.max(sheet[1] + page.height * 0.05, ...limit.map(s => s[3] + 2));
				const room: PdfBox = over ? [whole[0], whole[3], whole[2], end] : [whole[0], end, whole[2], whole[1]];
				part = room[3] - room[1] > 50 ? room : sheet;
				sure = room[3] - room[1] > 50 ? 1 : 0;
			}
			// The words at its edge (a scale's numbers), then a little room, but nothing of its caption.
			const small = page.runs.filter(r => r.text.trim() && r.text.trim().length <= 14).map(r => upright(r.rect));
			for (let round = 0; round < 2 && sure === 2; round++) {
				for (const r of small) {
					if (across(r, part) < -6 || down(r, part) < -6 || [...stops, whole].some(s => across(s, r) > 0 && down(s, r) > 0)) continue;
					part = around([part, r]);
				}
			}
			const shown: PdfBox = [
				Math.max(sheet[0], part[0] - 4),
				Math.max(sheet[1], part[1] - 4),
				Math.min(sheet[2], part[2] + 4),
				Math.min(sheet[3], part[3] + 4)
			];
			if (across(shown, whole) > 0) {
				if (part[1] >= whole[3] - 4) shown[1] = Math.max(shown[1], whole[3] + 0.5);
				else if (part[3] <= whole[1] + 4) shown[3] = Math.min(shown[3], whole[1] - 0.5);
			}
			const key = `${c.kind}-${c.number}`, top = Math.max(shown[3], whole[3]);
			const item = {
				key,
				kind: c.kind,
				number: c.number,
				page: i + 1,
				blockId: b.id,
				caption,
				box: shown,
				fraction: Math.min(1, Math.max(0, 1 - (top - oy) / Math.max(1, page.height))),
				sure: sure + (b.type === 'caption' ? 1 : 0) - (b.tableRow === undefined ? 0 : 0.5)
			};
			const before = found.get(key);
			if (!before || item.sure > before.sure) found.set(key, item);
		}
	});
	return [...found.values()].sort((a, b) => a.page - b.page || a.fraction - b.fraction).map(({ sure: _, ...f }) => f);
}
