/**
 * Books-C · a table of contents read from the page structure, for a paper
 * whose PDF carries no outline of its own (most preprints and journal files).
 * A heading counts when it opens running text; the labels of a figure, a
 * running head and a table's column heads can be typed as headings too.
 */
import type { SourceBlock } from '../types/models';

export interface ContentsItem {
	/** 1-based. */
	page: number;
	/** Where on the page the heading starts, 0 (top) – 1. */
	fraction: number;
	title: string;
	/** 0: a section, 1: a smaller heading under it. */
	level: number;
	/** The heading's block. */
	blockId: string;
	/** Its translation, once its page is translated. */
	translation?: string;
}

const MAX_TITLE = 120, MAX_ITEMS = 400;

const tidy = (text: string): string => {
	const t = text.replace(/\s+/g, ' ').trim();
	// "M E T H O D S", "A B S T R A C T": letters set apart.
	return /^(?:\p{L} ){3,}\p{L}$/u.test(t) ? t.replace(/ /g, '') : t;
};
/** How often the running text sets a word in capitals, and how often not. */
export type WordCases = ReadonlyMap<string, { upper: number; lower: number }>;
export function wordsOf(pages: readonly (readonly Pick<SourceBlock, 'type' | 'sourceText'>[])[]): WordCases {
	const out = new Map<string, { upper: number; lower: number }>();
	for (const blocks of pages) {
		for (const b of blocks) {
			if (b.type !== 'paragraph' && b.type !== 'list' && b.type !== 'caption') continue;
			// "METHODS: …": a heading set into its paragraph.
			for (const m of b.sourceText.replace(/^[\p{Lu}\s&,-]{4,}[:.]/u, '').matchAll(/\p{L}{2,}/gu)) {
				const w = m[0], k = w.toLowerCase();
				if (w === k && w === w.toUpperCase()) continue; // no case
				const n = out.get(k) ?? { upper: 0, lower: 0 };
				if (w === w.toUpperCase()) n.upper++;
				else n.lower++;
				out.set(k, n);
			}
		}
	}
	return out;
}

const SMALL = /^(?:a|an|and|as|at|but|by|for|from|in|into|nor|of|on|or|over|per|the|to|under|versus|via|vs|with|without)$/;
/** A heading set in capitals as it would be read: "GAPS IN KNOWLEDGE" is "Gaps in Knowledge", and "CT" stays "CT". */
export function readable(title: string, words: WordCases = new Map()): string {
	const own = title.match(/\p{L}/gu) ?? [];
	if (own.length < 4 || own.some(c => c !== c.toUpperCase()) || !own.some(c => c !== c.toLowerCase())) return title;
	// "A U T H O R  C O N T R I B U T I O N": letters set apart, the words are not known.
	if ((title.match(/(?<!\p{L})\p{L}(?!\p{L})/gu) ?? []).length > 3) return title;
	let first = true;
	return title.replace(/\p{L}+(?:['’]\p{L}+)?/gu, (w, at: number) => {
		const k = w.toLowerCase(), seen = words.get(k), opens = first;
		const numeral = /^[IVX]+$/.test(w) && (opens || w.length > 1);
		first = opens && numeral;
		if (numeral || w.length === 1 && /[-\d.]$/.test(title.slice(0, at)) || seen && seen.upper > seen.lower && w.length <= 8) return w;
		if (!opens && SMALL.test(k) && !/[:.]\s*$/.test(title.slice(0, at))) return k;
		return w[0] + k.slice(1);
	});
}

/** A translated heading on one line. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The headings of the PDF's own outline as the paper prints them, to find their translations: by page and words. */
export function outlineBlocks(
	entries: readonly { title: string; page: number }[],
	pages: readonly (readonly Pick<SourceBlock, 'id' | 'type' | 'sourceText'>[])[]
): (string | undefined)[] {
	const plain = (t: string): string => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
	const bare = (t: string): string => plain(t.replace(/^\s*(?:\d+(?:\.\d+)*|[IVX]+|[A-Z])[.)]?\s+/u, ''));
	return entries.map(e => {
		const want = plain(e.title), less = bare(e.title);
		if (less.length < 3) return undefined;
		// The outline may point to the end of the page before.
		for (const page of [e.page, e.page + 1]) {
			const found = (pages[page - 1] ?? []).filter(b => (b.type === 'heading' || b.type === 'title') && b.sourceText.length < 300);
			const hit = found.find(b => plain(b.sourceText) === want) ?? found.find(b => bare(b.sourceText) === less);
			if (hit) return hit.id;
		}
		return undefined;
	});
}

const letters = (t: string): number => (t.match(/\p{L}/gu) ?? []).length;
/** The words alone, so "Journal 12" and "Journal 13" are one running head; a section number tells sections apart. */
const key = (t: string): string => (/^\d+(?:\.\d+)*\.?(?=\s)/.exec(t)?.[0] ?? '') + t.toLowerCase().replace(/[^\p{L}]+/gu, '');

const FIGURE = /^(?:fig(?:ure)?|table|图|表|圖)\.?\s*\d/iu;
/** Lines set like headings that are not: equations, measured values, authors, citations, dates. */
function isTitle(t: string): boolean {
	if (letters(t) < 4 || t.length > MAX_TITLE || FIGURE.test(t)) return false;
	// Opens with a capital (or a script without case), or with a section number and one.
	if (!/^(?:(?:\d+|[A-Z]|[IVX]+)(?:\.(?:\d+|[A-Z]))*[.)]?\s+)?(?:\p{Lu}|\p{Lo})/u.test(t)) return false;
	if (/[=≤≥∫∑•]|[¹²³⁴⁵⁶⁷⁸⁹⁰]|\|/.test(t)) return false;
	if (/\bet al\b|\b(?:MD|PhD|MBBS|MSc)\b|\bVol\.|\(\d{4}\)|\bdoi\b|https?:|@/.test(t)) return false;
	// "336 Role of Dynamic CT…": a running head with its page number.
	if (/^\d{3,}\s/.test(t)) return false;
	return !/[.,;]$/.test(t) && !/^(?:received|accepted|published|keywords?|key words|correspond\w*|author for correspondence)\b/i.test(t);
}
const REFERENCES = /^(?:\d+\.?\s*)?(?:references|bibliography|literatur|参考文献|參考文獻)$/iu;
/** What a paper opens with: names and notes set above it on the first page are not sections. */
const OPENING = /^(?:(?:\d+|I)\.?\s*)?(?:abstract|summary|introduction|background|highlights|key points|zusammenfassung|摘要|引言|前言|背景)$/iu;
/** What may still follow the references. */
const AFTER_REFERENCES = /append|suppl|abbrev|附录|附錄|补充|補充/iu;

/** Running text right under the heading, in its column. */
function opensText(h: SourceBlock, blocks: readonly SourceBlock[]): boolean {
	const a = h.boundingBox;
	if (!a) return false;
	const reach = Math.max(h.fontSize ?? 0, 9) * 4;
	return blocks.some(b => {
		const o = b.boundingBox;
		if (b === h || !o || b.tableRow !== undefined || b.imageTextRegionPdf) return false;
		const gap = o.y - (a.y + a.height);
		if (gap < -a.height || gap > reach || Math.min(a.x + a.width, o.x + o.width) - Math.max(a.x, o.x) < Math.min(a.width, o.width) * 0.3) return false;
		if (b.type === 'heading') return o.y > a.y && (b.fontSize ?? 0) <= (h.fontSize ?? 0) + 0.5 && letters(b.sourceText) > 3 && o.width >= 60;
		return (b.type === 'paragraph' || b.type === 'list') && o.width >= Math.max(h.fontSize ?? 0, 9) * 12 && b.sourceText.length > 60;
	});
}

/** `pages`: the structured blocks of each page; `sizesPt`: each page's size in points. */
export function contentsOf(pages: readonly (readonly SourceBlock[])[], sizesPt: readonly { width: number; height: number }[]): ContentsItem[] {
	const found: (ContentsItem & { size: number; right: boolean })[] = [];
	const words = wordsOf(pages);
	pages.forEach((blocks, i) => {
		for (const h of blocks) {
			if (h.type !== 'heading') continue;
			const title = tidy(h.sourceText).replace(/\s*[:：]$/, '');
			if (!isTitle(title) || !opensText(h, blocks)) continue;
			const box = h.boundingBox!, size = sizesPt[i] ?? { width: 612, height: 792 };
			found.push({
				page: i + 1,
				fraction: Math.min(1, Math.max(0, box.y / Math.max(1, size.height))),
				title: readable(title, words),
				level: 0,
				blockId: h.id,
				size: h.fontSize ?? 0,
				right: box.x >= size.width / 2
			});
		}
	});
	// The same words at the top of page after page are a running head.
	const seen = new Map<string, Set<number>>();
	for (const f of found) seen.set(key(f.title), (seen.get(key(f.title)) ?? new Set()).add(f.page));
	// Down the left column, then the right (the reading order of a page with a figure can be out of turn).
	const ordered = found.filter(f => (seen.get(key(f.title))?.size ?? 0) < 3).sort((a, b) =>
		a.page - b.page || Number(a.right) - Number(b.right) || a.fraction - b.fraction
	).filter((f, i, all) => !i || all[i - 1]!.page !== f.page || key(all[i - 1]!.title) !== key(f.title));
	const last = ordered.map(f => REFERENCES.test(f.title)).lastIndexOf(true);
	// Past the references only an appendix or a list of abbreviations opens.
	const first = ordered.findIndex(f => f.page <= 2 && OPENING.test(f.title));
	const opening = ordered[first];
	// In the right column too: an affiliation above the abstract. A numbered section there may well stand higher.
	const above = (f: typeof ordered[number]): boolean =>
		opening?.page === 1 && f.page === 1 && f.fraction < opening.fraction - 0.01 && !OPENING.test(f.title) && !/^(?:\d|[IVX]+\.)/.test(f.title);
	const kept = ordered.filter((f, i) => (last < 0 || i <= last || AFTER_REFERENCES.test(f.title)) && (i >= first || f.page > 1) && !above(f));
	// Two sizes at most: the larger ones are sections.
	const sizes = [...new Set(kept.map(f => Math.round(f.size * 2) / 2))].sort((a, b) => b - a);
	const sections = kept.length ? kept.map(f => f.size).sort((a, b) => a - b)[Math.floor(kept.length * 0.75)]! : 0;
	return kept.slice(0, MAX_ITEMS).map(({ size, right: _, ...f }) => ({ ...f, level: sizes.length > 1 && size < sections - 0.4 ? 1 : 0 }));
}
