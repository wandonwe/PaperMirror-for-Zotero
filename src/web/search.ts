/**
 * DuoLeaf 0.2: finding words in a paper, in its original and in its translation. It reads the structured text in
 * memory, not the page: the pages far from view are not in the page at all (they are let go while reading).
 */

export interface SearchBlock {
	id: string;
	/** Down the page, 0 (top) – 1. */
	fraction: number;
	source: string;
	translation?: string;
}

export interface SearchHit {
	/** 1-based. */
	page: number;
	fraction: number;
	blockId: string;
	snippet: string;
	/** Where the words are in the snippet (UTF-16), as [start, length]. */
	marks: [number, number][];
	inTranslation: boolean;
}

export interface SearchResult {
	hits: SearchHit[];
	/** Paragraphs found, those past the limit too. */
	total: number;
}

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

interface Folded {
	text: string;
	/** For each character of `text`, where it comes from. */
	at: number[];
}

/** Case, accents, ligatures, kinds of dash and quote and the number of spaces do not matter; nor do spaces beside Chinese. */
export function fold(raw: string): Folded {
	const text: string[] = [], at: number[] = [];
	for (let i = 0; i < raw.length;) {
		const c = String.fromCodePoint(raw.codePointAt(i)!), from = i;
		i += c.length;
		if (/\s/.test(c)) {
			if (text.length && text[text.length - 1] !== ' ') {
				text.push(' ');
				at.push(from);
			}
			continue;
		}
		if (c === '\u00AD' || c === '\u200B') continue;
		const plain = c.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(
			/[\u201C\u201D]/g,
			'"'
		);
		if (CJK.test(c) && text[text.length - 1] === ' ') {
			text.pop();
			at.pop();
		}
		else if (text.length > 1 && text[text.length - 1] === ' ' && CJK.test(text[text.length - 2]!)) {
			text.pop();
			at.pop();
		}
		for (const p of plain) {
			for (let k = 0; k < p.length; k++) {
				text.push(p[k]!);
				at.push(from);
			}
		}
	}
	return { text: text.join(''), at };
}

const ROOM = 34;

/** The words found with some of what stands around them. */
function snippetOf(raw: string, found: readonly [number, number][]): { snippet: string; marks: [number, number][] } {
	const wide = CJK.test(raw), before = wide ? 14 : ROOM, after = wide ? 40 : 90;
	let start = Math.max(0, found[0]![0] - before), end = Math.min(raw.length, found[0]![1] + after);
	// Whole words.
	while (start > 0 && start > found[0]![0] - before - 14 && /[\p{L}\p{N}]/u.test(raw[start - 1]!) && !CJK.test(raw[start - 1]!)) start--;
	while (end < raw.length && end < found[0]![1] + after + 14 && /[\p{L}\p{N}]/u.test(raw[end]!) && !CJK.test(raw[end]!)) end++;
	if (/[\uDC00-\uDFFF]/.test(raw[start] ?? '')) start--;
	if (/[\uDC00-\uDFFF]/.test(raw[end] ?? '')) end++;
	const head = start > 0 ? '…' : '';
	return {
		snippet: head + raw.slice(start, end).replace(/\s/g, ' ') + (end < raw.length ? '…' : ''),
		marks: found.filter(([a, b]) => a >= start && b <= end).map(([a, b]) => [a - start + head.length, b - a])
	};
}

/** "CT" is not in "artifacts": up to two letters are a word of their own, up to four begin one, more may be anywhere. */
function stands(text: string, term: string, i: number): boolean {
	if (CJK.test(term) || term.length > 4) return true;
	const letter = (c: string | undefined): boolean => c !== undefined && /[a-z0-9]/.test(c);
	if (letter(term[0]) && letter(text[i - 1])) return false;
	const end = i + term.length;
	return term.length > 2 || !letter(term[term.length - 1]) || !letter(text[end]) || (text[end] === 's' && !letter(text[end + 1]));
}

/** The words in one text, as [from, to] in it; none where one of them is missing. */
function find(text: Folded, raw: string, terms: readonly string[]): [number, number][] {
	const out: [number, number][] = [];
	for (const term of terms) {
		let from = 0, any = false;
		for (let n = 0; n < 400 && out.length < 12; n++) {
			const i = text.text.indexOf(term, from);
			if (i < 0) break;
			from = i + term.length;
			if (!stands(text.text, term, i)) continue;
			any = true;
			const last = text.at[from - 1]!, size = String.fromCodePoint(raw.codePointAt(last)!).length;
			out.push([text.at[i]!, last + size]);
		}
		if (!any) return [];
	}
	return out.sort((a, b) => a[0] - b[0]);
}

export class PaperSearch {
	private readonly folded = new Map<string, Folded>();

	private of(raw: string): Folded {
		let f = this.folded.get(raw);
		if (!f) this.folded.set(raw, f = fold(raw));
		return f;
	}

	/** `pages`: each page's blocks in reading order. The words together; if they are nowhere, all of them in one paragraph. */
	run(query: string, pages: readonly (readonly SearchBlock[])[], limit = 200): SearchResult {
		const whole = fold(query).text.trim();
		// One letter finds half the paper; one Chinese character is a word.
		if (!whole || (whole.length < 2 && !CJK.test(whole))) return { hits: [], total: 0 };
		const words = [...new Set(whole.split(' ').filter(w => w.length > 1 || CJK.test(w)))];
		for (const terms of words.length > 1 ? [[whole], words] : [[whole]]) {
			const hits: SearchHit[] = [];
			let total = 0;
			pages.forEach((blocks, i) => {
				for (const b of blocks) {
					// What is being read comes first: found there, the original is not said again.
					for (const [raw, inTranslation] of [[b.translation, true], [b.source, false]] as const) {
						if (!raw) continue;
						const found = find(this.of(raw), raw, terms);
						if (!found.length) continue;
						total++;
						if (hits.length < limit) hits.push({ page: i + 1, fraction: b.fraction, blockId: b.id, ...snippetOf(raw, found), inTranslation });
						break;
					}
				}
			});
			if (total) return { hits, total };
		}
		return { hits: [], total: 0 };
	}
}
