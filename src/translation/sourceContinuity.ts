/**
 * Translation-only links between source sentence fragments. A link never
 * changes a block's text, ID, page, geometry or order. The graph is built from
 * the complete source order, before cached/missing/risky blocks are filtered.
 */
import type { SourceBlock } from '../types/models';

export interface ContinuationContext {
	before: string;
	after: string;
}

type Rect = [number, number, number, number];
type Candidate = { block: SourceBlock; index: number; all: SourceBlock[] };
type Node = Candidate & { previous?: Node; next?: Node };

// Keep a complete sentence-side or omit it. Taking the last N characters of
// an oversized sentence could remove its negation, subject or temporal clause.
const MAX_SIDE_CHARS = 1800;
const CLOSERS = /[)\]}'"”’»」』]/;
const SUPERSCRIPTS = /[⁰¹²³⁴⁵⁶⁷⁸⁹]/;
const TERMINALS = /[.!?。！？]/;

// Recognise specific abbreviation roles, rather than suppressing every stop
// before a lower-case letter or every capitalised token. At the end of the
// available text even a known abbreviation remains an ambiguous sentence end.
const SENTENCE_STARTER =
	/^(?:A|An|The|This|That|These|Those|It|We|They|He|She|Our|However|Therefore|Furthermore|Moreover|Nevertheless|In|For|After|Before|When|No|Neither|All|There|Both|Each|Results|Methods|Conclusions?|Discussion)\b/;

function abbreviationPeriod(text: string, index: number, end: number): boolean {
	const following = text.slice(end).trimStart();
	if (!following) return false;
	const prefix = text.slice(0, index + 1);
	// Internal dots of an initialism (i.e., e.g., U.S.) cannot end a sentence.
	if (/^[A-Za-z]\./.test(text.slice(index + 1))) return true;
	// Explanatory/comparison abbreviations can introduce names or acronyms too.
	if (/\b(?:i\.e|e\.g|viz|cf|vs|resp)\.$/i.test(prefix)) return true;
	// Figure/equation/reference labels use numbers, letter-number labels or a
	// single/roman label. A following ordinary capitalised sentence is excluded.
	if (/\b(?:figs?|eqs?|refs?|secs?|vols?|nos?|pp?|chaps?|arts?|apps?|suppl)\.$/i.test(prefix) && /^[([]?(?:[A-Z]?\d|[IVX]+\b|[A-Z]\b)/.test(following)) {
		return true;
	}
	// Titles and personal initials are followed by a name/initial chain, not an
	// arbitrary capitalised sentence. Common sentence openers veto that reading.
	const nameFollows = !SENTENCE_STARTER.test(following)
		&& /^(?:(?:[A-Z]\.)\s*)*(?:[A-Z][\p{Ll}\p{M}'’\-]+|(?:van|von|de|del|da|di)\s+[A-Z][\p{Ll}\p{M}'’\-]+)/u.test(following);
	if (nameFollows && (/\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St)\.$/i.test(prefix) || /\b[A-Z]\.$/.test(prefix))) return true;
	// These abbreviations can finish a sentence, so only visible continuation
	// evidence lets their internal stop remain part of the unfinished sentence.
	const continues = /^[\p{Ll}\p{N},;:]/u.test(following);
	if (continues && /\b(?:et\s+al|etc|approx|ca|Inc|Ltd|Co|Ph\.D|M\.D|B\.Sc|M\.Sc|D\.Phil)\.$/i.test(prefix)) return true;
	return continues && /(?:\b[A-Za-z]\.){2,}$/.test(prefix);
}

function clean(text: string): string {
	return text.trim().replace(/\s+/g, ' ');
}

/** Sentence stops, excluding decimals and dotted initials such as i.e./e.g. */
function sentenceStops(text: string): number[] {
	const stops: number[] = [];
	for (let i = 0; i < text.length; i++) {
		const char = text[i]!;
		if (!TERMINALS.test(char)) continue;
		if (char === '.' && /\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? '')) continue;
		let end = i + 1;
		while (end < text.length && (CLOSERS.test(text[end]!) || SUPERSCRIPTS.test(text[end]!))) end++;
		if (char === '.' && abbreviationPeriod(text, i, end)) continue;
		// Punctuation embedded in a word/identifier is not a sentence boundary.
		if (end < text.length && !/\s/.test(text[end]!)) continue;
		stops.push(end);
	}
	return stops;
}

function unfinished(text: string): boolean {
	const value = clean(text);
	if (!value) return false;
	const stops = sentenceStops(value);
	return stops[stops.length - 1] !== value.length;
}

function tailSentence(text: string): { text: string; hasStart: boolean } {
	const value = clean(text);
	const stops = sentenceStops(value);
	const last = stops[stops.length - 1];
	return { text: last === undefined ? value : value.slice(last).trim(), hasStart: last !== undefined };
}

function headSentence(text: string): { text: string; hasEnd: boolean } {
	const value = clean(text);
	const end = sentenceStops(value)[0];
	return { text: end === undefined ? value : value.slice(0, end).trim(), hasEnd: end !== undefined };
}

function startsContinuation(text: string): boolean {
	const value = clean(text);
	// Capitals alone cannot establish continuation into a new paragraph. A
	// lower-case word, number, unfinished parenthesis/list, or comparator can.
	return /^[\p{Ll}\p{N},;:)\]\-–—(<≤≥=]/u.test(value);
}

/** No sentence ends on one of these: what follows carries it on, whatever its first letter ("…the AUC for" | "CTA was 0.81", 2699 p5). */
const DANGLING = /(?:^|\s)(?:a|an|the|of|for|in|on|to|with|by|and|or|from|at|as|than|between|into|that|which|whose|is|are|was|were|be|been)$/;
/** An acronym, a symbol or a figure name; "…was free to" | "Statistical analysis…" is a new paragraph (3278 p3). */
const CAPITAL_IN_SENTENCE = /^(?:\p{Lu}[\p{Lu}\p{N}\-–]|(?:Figs?|Figures?|Tables?|Eqs?|Equations?|Sections?)\b)/u;
/** "5.10 Ternary codes…", "(b) (Difficult)…", "2. Get rid of…": a numbered item opens, whatever stood open before it (3200). */
const NUMBERED_ITEM = /^(?:\(?\d+(?:\.\d+)*[.)]?\s+\p{Lu}\p{Ll}{2,}|\((?:[a-z]|[ivx]+)\)\s)/u;
/** A word cut by a hyphen is not finished by one of these ("domi-" | "beyond", 2845 p4). */
const WHOLE_WORD = /^(?:a|an|the|of|for|in|on|to|with|by|and|or|from|at|as|than|between|beyond|is|are|was|were|that|which|where|when)\b/;
function carriesOn(x: SourceBlock, y: SourceBlock): boolean {
	const head = clean(y.sourceText);
	if (!y.isReference && NUMBERED_ITEM.test(head)) return false;
	if (/\p{L}-$/u.test(clean(x.sourceText)) && WHOLE_WORD.test(head)) return false;
	return startsContinuation(y.sourceText) || (!x.isReference && DANGLING.test(clean(x.sourceText)) && CAPITAL_IN_SENTENCE.test(clean(y.sourceText)));
}

function isBody(block: SourceBlock): boolean {
	if (block.type !== 'paragraph' && block.type !== 'list') return false;
	// 5.0 (校验 r22, 2852 p74): a reference entry wraps across columns and pages
	// like any sentence ("…echocardiography in patients" | "with cryptogenic
	// cerebral ischaemia: a meta-analysis."). Entries link only to entries.
	if (block.translationMode === 'preserve' || block.imageTextRegionPdf) return false;
	if (block.tableId !== undefined || block.tableRow !== undefined || block.tableCol !== undefined) return false;
	return !block.sourceRegion || block.sourceRegion.kind === 'body-column';
}

/** Entries rarely end in a full stop (a DOI, a page range) and the next one opens with its number: only a lower-case tail continues one. */
function referenceLink(x: SourceBlock, y: SourceBlock): boolean {
	if (!!x.isReference !== !!y.isReference) return false;
	if (!x.isReference || /^\p{Ll}/u.test(clean(y.sourceText))) return true;
	// "…Joint Journal, 101B," | "559–564. Available from:" — a comma, then a page range, not an entry number (3386 p13).
	return /,$/.test(clean(x.sourceText)) && /^\d+\s*[-–—]\s*\d+\b/.test(clean(y.sourceText));
}

function isSectionBarrier(block: SourceBlock): boolean {
	if (block.type !== 'heading' && block.type !== 'title') return false;
	if ((block.sourceRegion && block.sourceRegion.kind !== 'body-column') || block.imageTextRegionPdf) return false;
	// A figure/table title is not a section boundary in the body stream.
	return !/^(?:fig(?:ure)?\.?|table|图|表|圖)\s*\d/iu.test(clean(block.sourceText));
}

function candidates(blocks: SourceBlock[]): Candidate[] {
	const hasOwnedBody = blocks.some(b => isBody(b) && b.sourceRegion?.kind === 'body-column');
	return blocks.flatMap((block, index) =>
		isBody(block) && (!hasOwnedBody || block.sourceRegion?.kind === 'body-column') && clean(block.sourceText) ? [{ block, index, all: blocks }] : []
	);
}

function rects(block: SourceBlock): Rect[] | undefined {
	const lines = block.lineRectsPdf;
	if (!lines?.length || !lines.every(r => r.length === 4 && r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1])) return undefined;
	const box = block.boundingBox;
	if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) return undefined;
	return lines;
}

function width(block: SourceBlock): number {
	const owned = block.sourceRegion?.kind === 'body-column' ? block.sourceRegion.boundsPdf : undefined;
	return owned && owned.every(Number.isFinite) && owned[2] > owned[0] ? owned[2] - owned[0] : block.boundingBox?.width ?? 0;
}

function fontSize(block: SourceBlock): number {
	if (Number.isFinite(block.fontSize) && block.fontSize! > 0) return block.fontSize!;
	const line = block.lineRectsPdf?.[0];
	return line ? line[3] - line[1] : 0;
}

function comparable(a: SourceBlock, b: SourceBlock): boolean {
	if (!rects(a) || !rects(b)) return false;
	const wa = width(a), wb = width(b);
	const fa = fontSize(a), fb = fontSize(b);
	// 4.9: one sentence is set in one size. 0.8 let a 7pt figure legend ending
	// in a comma claim the 8.5pt body paragraph below it as its continuation
	// (JAMA Neurology 2025 p2), so the legend's translation absorbed body text.
	return Math.min(wa, wb) / Math.max(wa, wb) >= 0.75 && Math.min(fa, fb) / Math.max(fa, fb) >= 0.9;
}

function filledTail(block: SourceBlock): boolean {
	const lines = rects(block);
	if (!lines) return false;
	const last = lines[lines.length - 1]!;
	const owned = block.sourceRegion?.kind === 'body-column' ? block.sourceRegion.boundsPdf : undefined;
	const right = owned?.every(Number.isFinite) ? owned[2] : block.boundingBox!.x + block.boundingBox!.width;
	const w = width(block);
	return last[2] - last[0] >= w * 0.75 && Math.abs(right - last[2]) <= Math.max(fontSize(block) * 1.5, w * 0.035);
}

function sectionBetween(a: Candidate, b: Candidate): boolean {
	return a.all.slice(a.index + 1, b.index).some(isSectionBarrier);
}

/** A heading with body text under it; the panel titles and tick labels of a figure can be typed as headings too (2699 p10). */
function opensSection(heading: SourceBlock, all: readonly SourceBlock[]): boolean {
	const box = heading.boundingBox;
	if (!box) return true;
	const size = fontSize(heading) || box.height;
	const wide = all.some(o =>
		bodyLike(o) && o.boundingBox!.width >= box.width && sharesColumn(box, o.boundingBox!) && o.boundingBox!.y >= box.y &&
		o.boundingBox!.y - (box.y + box.height) <= size * 4
	);
	// Letters enough for a section title keep the old, strict reading.
	return wide || (clean(heading.sourceText).match(/\p{L}/gu) ?? []).length > 6;
}

function boundaryHasSection(item: Candidate, side: 'before' | 'after'): boolean {
	return (side === 'before' ? item.all.slice(0, item.index) : item.all.slice(item.index + 1)).some(b => isSectionBarrier(b) && opensSection(b, item.all));
}

function samePageLink(a: Candidate, b: Candidate): boolean {
	const x = a.block, y = b.block;
	if (x.pageIndex !== y.pageIndex || sectionBetween(a, b) || !referenceLink(x, y)) return false;
	if (!unfinished(x.sourceText) || !startsContinuation(y.sourceText) || !comparable(x, y)) return false;
	const bx = x.boundingBox!, by = y.boundingBox!;
	const overlap = Math.min(bx.x + bx.width, by.x + by.width) - Math.max(bx.x, by.x);
	const sameColumn = typeof x.column === 'number' && typeof y.column === 'number' ? x.column === y.column : overlap >= Math.max(bx.width, by.width) * 0.55;
	if (sameColumn) {
		const gap = by.y - (bx.y + bx.height);
		return overlap >= Math.max(bx.width, by.width) * 0.55 && gap >= -fontSize(x) * 0.5 && gap <= Math.max(fontSize(x), fontSize(y)) * 2.5;
	}
	// A column wrap must proceed to the immediately following column. Missing
	// column stamps cannot prove a wrap, so they are deliberately not guessed.
	return typeof x.column === 'number' && x.column >= 0 && y.column === x.column + 1 && by.x > bx.x && filledTail(x) && columnEnd(a)
		&& !columnBetween(x, y, a.all);
}

/**
 * TRACE A4: a column wraps from its last text to the next column's first. A
 * line with more text of its own column right below it is mid-column — 2609
 * p8, a reference list broken into single lines across three columns, linked
 * line to line at the same height. Text far below (a footnote, after a gap of
 * three lines) does not count. Only the end of the column is checked: the
 * next column may well open under a table or a side box (3145 p22, 3064 p1).
 */
function columnEnd(item: Candidate): boolean {
	const self = item.block;
	const box = self.boundingBox!, size = fontSize(self), bottom = box.y + box.height;
	// boundingBox is measured from the top: a larger y lies lower on the page.
	return !item.all.some(o =>
		o !== self && o.column === self.column && isBody(o) && !!o.boundingBox && !!clean(o.sourceText)
		&& o.boundingBox.y >= bottom - size * 0.5 && o.boundingBox.y - bottom <= size * 3
	);
}

function crossPageLink(a: Candidate, b: Candidate): boolean {
	return b.block.pageIndex === a.block.pageIndex + 1
		&& referenceLink(a.block, b.block)
		&& !boundaryHasSection(a, 'after') && !boundaryHasSection(b, 'before')
		&& unfinished(a.block.sourceText) && carriesOn(a.block, b.block)
		&& !!rects(a.block) && !!rects(b.block) && alike(a.block, b.block) && filledTail(a.block);
}

/*
 * 5.7 · Column wraps read from the page itself.
 *
 * The rules above follow the reading order and the column stamps. Where those
 * are wrong — both columns stamped 0 (3145, 3244), stamps 0 and 2 for
 * neighbours (3358), body text that owns no region (2609 p5, 3276 p4), a page
 * in two bands (3098 p5) — a sentence stays open on both sides. What is still
 * open after them is paired by position: the unfinished last line of a column
 * with the lower-case first line of the column next to it. Nothing is guessed:
 * a side with no single answer stays open.
 */
type Box = { x: number; y: number; width: number; height: number };

/** Narrower than this many letter heights is a figure label or an index entry (3244 p7, 3225 p137), not a text column; three-column references are 16. */
const MIN_COLUMN_EM = 12;

/** Running text by type and typography, whether or not a body region owns it. */
function bodyLike(block: SourceBlock): boolean {
	return isBody(block) && !!block.boundingBox && !!rects(block) && !!clean(block.sourceText) && block.boundingBox.width >= fontSize(block) * MIN_COLUMN_EM;
}

function sharesColumn(a: Box, b: Box): boolean {
	return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >= Math.min(a.width, b.width) * 0.5;
}

/** One column's text by the boxes themselves: an owning region can be drawn over both columns (2609 p2, 2699 p6). */
function alike(x: SourceBlock, y: SourceBlock): boolean {
	const wx = x.boundingBox!.width, wy = y.boundingBox!.width, fx = fontSize(x), fy = fontSize(y);
	return comparable(x, y) || (Math.min(wx, wy) / Math.max(wx, wy) >= 0.9 && Math.min(fx, fy) / Math.max(fx, fy) >= 0.9);
}

/** The last line runs to its column's edge, or stops short by less than the next word (ragged setting, 3098 p5). */
function brokenTail(x: SourceBlock, y: SourceBlock, all: readonly SourceBlock[]): boolean {
	if (filledTail(x)) return true;
	const lines = rects(x);
	if (!lines || lines.length < 2) return false;
	const own = x.boundingBox!;
	// The column's edge from every paragraph and caption set on this left edge, unless it runs across columns.
	const column = all.filter(o =>
		(o.type === 'paragraph' || o.type === 'caption') && !!o.boundingBox && Math.abs(o.boundingBox.x - own.x) <= fontSize(x) &&
		o.boundingBox.width <= own.width * 1.3
	);
	const last = lines[lines.length - 1]!, right = Math.max(...lines.map(l => l[2]), ...column.map(o => o.boundingBox!.x + o.boundingBox!.width));
	const word = /^\S+/.exec(clean(y.sourceText))?.[0].length ?? 0;
	return right - last[2] <= fontSize(x) * Math.max(1.5, Math.min(word, 12) * 0.5 + 0.25);
}

/** Text or a heading of the same column directly above or below, within three lines; floats (table cells, captions, figure text) do not count. */
function touching(self: SourceBlock, all: readonly SourceBlock[], side: 'above' | 'below'): boolean {
	const box = self.boundingBox!, size = fontSize(self);
	return all.some(o => {
		const other = o.boundingBox;
		if (o === self || !other || !clean(o.sourceText) || !sharesColumn(box, other)) return false;
		// A paragraph's short last line counts, however narrow.
		if (!isBody(o) && o.type !== 'heading' && o.type !== 'title') return false;
		// A footnote in smaller type under the column is not its text (2757 p1).
		if (isBody(o) && fontSize(o) < size * 0.9) return false;
		const gap = side === 'below' ? other.y - (box.y + box.height) : box.y - (other.y + other.height);
		return gap >= -size * 0.5 && gap <= size * 3;
	});
}

function openTail(block: SourceBlock, all: readonly SourceBlock[]): boolean {
	return bodyLike(block) && unfinished(block.sourceText) && !touching(block, all, 'below');
}

function columnTop(block: SourceBlock, all: readonly SourceBlock[]): boolean {
	return bodyLike(block) && !touching(block, all, 'above');
}

/** Whether `b` stands in a column right of `a`. */
function rightOf(a: Box, b: Box): boolean {
	return b.x >= a.x + a.width * 0.9;
}

/** A column of running text between the two: the wrap would skip it. */
function columnBetween(x: SourceBlock, y: SourceBlock, all: readonly SourceBlock[]): boolean {
	const a = x.boundingBox!, b = y.boundingBox!;
	return all.some(o => o !== x && o !== y && bodyLike(o) && alike(x, o) && rightOf(a, o.boundingBox!) && rightOf(o.boundingBox!, b));
}

/** Pairs of open column ends and starts of one page, given the blocks the reading order already linked. */
function columnWraps(all: readonly SourceBlock[], hasNext: ReadonlySet<SourceBlock>, hasPrevious: ReadonlySet<SourceBlock>): [SourceBlock, SourceBlock][] {
	const tails = all.filter(b => !hasNext.has(b) && openTail(b, all));
	const heads = all.filter(b => !hasPrevious.has(b) && columnTop(b, all));
	const target = new Map<SourceBlock, SourceBlock>();
	for (const t of tails) {
		const a = t.boundingBox!;
		const options = heads.filter(h => {
			const b = h.boundingBox!;
			return h !== t && rightOf(a, b) && b.y <= a.y + a.height && alike(t, h) && !columnBetween(t, h, all);
		});
		// A page in bands: the wrap goes to the top of its own band, the lowest start above the tail's end.
		options.sort((m, n) => n.boundingBox!.y - m.boundingBox!.y);
		const h = options[0];
		if (h && carriesOn(t, h) && brokenTail(t, h, all) && referenceLink(t, h)) target.set(t, h);
	}
	// Two ends above one start: the column's text ends at the lower one (the other stops at a figure or an equation).
	const claim = new Map<SourceBlock, SourceBlock>();
	for (const [t, h] of target) {
		const other = claim.get(h);
		if (!other || t.boundingBox!.y > other.boundingBox!.y) claim.set(h, t);
	}
	return [...claim].map(([h, t]) => [t, h]);
}

/**
 * The block a sentence leaves the page from, and the one it enters by. The
 * reading order's answer stands unless an open column end stands right of the
 * tail (an open start left of the head): the page's text does not leave from a
 * column with another unfinished one after it (2699 p10, 3276 p4).
 */
function pageEnd(group: readonly Node[], extra: readonly Node[], blocks: readonly SourceBlock[], side: 'tail' | 'head'): Node | undefined {
	const usual = side === 'tail' ? pageTail(group) : pageHead(group);
	const known = new Map([...group, ...extra].map(n => [n.block, n]));
	const open = blocks.filter(b => {
		const node = known.get(b);
		return side === 'tail'
			? !node?.next && filledTail(b) && openTail(b, blocks)
			: !node?.previous && startsContinuation(b.sourceText) && columnTop(b, blocks);
	});
	// The outermost column that has an open side; in it, the lowest end (the topmost start).
	const further = (p: SourceBlock, q: SourceBlock) => side === 'tail' ? rightOf(q.boundingBox!, p.boundingBox!) : rightOf(p.boundingBox!, q.boundingBox!);
	const past = (p: SourceBlock, q: SourceBlock) => side === 'tail' ? p.boundingBox!.y > q.boundingBox!.y : p.boundingBox!.y < q.boundingBox!.y;
	const best = open.filter(b => !open.some(o => further(o, b) || (sharesColumn(o.boundingBox!, b.boundingBox!) && past(o, b))))[0];
	// Already joined inside the page: it has no open side left for another page.
	const spent = side === 'tail' ? !!usual?.next : !!usual?.previous;
	if (!best || best === usual?.block) return spent ? undefined : usual;
	// A capital opens an earlier column: the page starts there, not at a later lower-case line (2699 p6).
	const earlier = side === 'head'
		? blocks.filter(b => bodyLike(b) && alike(b, best) && further(b, best) && columnTop(b, blocks) && !known.get(b)?.previous)
		: [];
	const chosen = earlier.filter(b => !earlier.some(o => further(o, b) || past(o, b)))[0] ?? best;
	const nodeOf = () => known.get(chosen) ?? { block: chosen, index: blocks.indexOf(chosen), all: blocks as SourceBlock[] };
	if (!usual) return nodeOf();
	// The usual answer is itself closed — a finished note, or a start already joined to the column before it.
	const closed = side === 'tail' ? !!usual.next || !unfinished(usual.block.sourceText) : !!usual.previous || !startsContinuation(usual.block.sourceText);
	return closed || further(best, usual.block) ? nodeOf() : usual;
}

/** Whether bounded adjacent-page extraction can supply missing body context. */
export function pageContinuityNeeds(blocks: SourceBlock[]): { previous: boolean; next: boolean } {
	const body = candidates(blocks).map(item => ({ ...item } as Node));
	const extra = linkPage(body, blocks);
	const first = pageEnd(body, extra, blocks, 'head'), last = pageEnd(body, extra, blocks, 'tail');
	return {
		previous: !!first && first.block.pageIndex > 0 && !!rects(first.block)
			&& startsContinuation(first.block.sourceText) && !boundaryHasSection(first, 'before'),
		next: !!last && unfinished(last.block.sourceText) && filledTail(last.block) && !boundaryHasSection(last, 'after')
	};
}

function beforeContext(node: Node): string {
	let cursor = node.previous;
	let result = '';
	let first: Node | undefined;
	let confirmedStart = false;
	while (cursor) {
		first = cursor;
		const part = tailSentence(cursor.block.sourceText);
		result = clean(`${part.text} ${result}`);
		if (result.length > MAX_SIDE_CHARS) return '';
		if (part.hasStart) {
			confirmedStart = true;
			break;
		}
		cursor = cursor.previous;
	}
	return first && (confirmedStart || reliableStart(first)) ? result : '';
}

function reliableStart(node: Node): boolean {
	// A source sentence can begin with an uppercase name/acronym, including
	// opening quotation/parenthesis. A lower-case/numeric graph boundary alone
	// cannot establish that a negation was not on an unavailable earlier page.
	if (/^[“‘"'(\[]*\p{Lu}/u.test(clean(node.block.sourceText))) return true;
	const samePageBefore = node.all.slice(0, node.index).filter(b => b.pageIndex === node.block.pageIndex);
	if (node.block.pageIndex === 0 && !samePageBefore.some(isBody)) return true;
	for (let i = samePageBefore.length - 1; i >= 0; i--) {
		const preceding = samePageBefore[i]!;
		if (isSectionBarrier(preceding)) return true;
		if (isBody(preceding)) return false;
	}
	return false;
}

function afterContext(node: Node): string {
	let cursor = node.next;
	let result = '';
	while (cursor) {
		const part = headSentence(cursor.block.sourceText);
		result = clean(`${result} ${part.text}`);
		if (result.length > MAX_SIDE_CHARS) return '';
		if (part.hasEnd) return result;
		cursor = cursor.next;
	}
	// Reaching a bounded graph edge without a full stop leaves a partial
	// thought. Do not present that partial side as a complete semantic context.
	return '';
}

/**
 * TRACE P2 (A3): a float set at the end or the start of a page's body
 * candidates — a sidebar much narrower than the text column ("Abbreviations
 * and acronyms", 2609 p2), or a short finished note under a figure (2609 p7) —
 * is not where the page's running text stops or starts. The tail is the last
 * candidate before such floats, the head the first after them; a float that
 * carries a sentence on from the block before it is part of the flow and stays.
 */
function isFloat<T extends Candidate>(item: T, group: readonly T[], atTail: boolean): boolean {
	const widths = group.map(c => c.block.boundingBox?.width ?? 0).filter(w => w > 0).sort((a, b) => a - b);
	const median = widths.length ? widths[Math.floor(widths.length / 2)]! : 0;
	const width = item.block.boundingBox?.width ?? 0;
	if (median > 0 && width > 0 && width < median * 0.5) return true;
	// Only at the tail: the head of a page is often the short, finished end of the sentence carried over.
	return atTail && !unfinished(item.block.sourceText) && (item.block.lineRectsPdf?.length ?? 99) <= 3;
}
function pageTail<T extends Candidate>(group: readonly T[]): T | undefined {
	let i = group.length - 1;
	while (i > 0 && isFloat(group[i]!, group, true) && !samePageLink(group[i - 1]!, group[i]!)) i--;
	return group[i];
}
function pageHead<T extends Candidate>(group: readonly T[]): T | undefined {
	let i = 0;
	while (i < group.length - 1 && isFloat(group[i]!, group, false) && !samePageLink(group[i]!, group[i + 1]!)) i++;
	return group[i];
}

/** The links inside one page: along the reading order, then the column wraps it missed. */
function linkPage(group: readonly Node[], blocks: readonly SourceBlock[]): Node[] {
	const link = (a: Node, b: Node) => {
		a.next = b;
		b.previous = a;
	};
	for (let i = 1; i < group.length; i++) {
		if (samePageLink(group[i - 1]!, group[i]!)) link(group[i - 1]!, group[i]!);
	}
	const nodes = new Map(group.map(n => [n.block, n]));
	const extra: Node[] = [];
	const nodeOf = (block: SourceBlock): Node => {
		let node = nodes.get(block);
		if (!node) {
			node = { block, index: blocks.indexOf(block), all: blocks as SourceBlock[] };
			nodes.set(block, node);
			extra.push(node);
		}
		return node;
	};
	const wraps = columnWraps(blocks, new Set(group.filter(n => n.next).map(n => n.block)), new Set(group.filter(n => n.previous).map(n => n.block)));
	for (const [a, b] of wraps) link(nodeOf(a), nodeOf(b));
	return extra;
}

/**
 * Neighbours are source-only and must belong to the immediately adjacent
 * pages. Contexts are returned only for the supplied current-page blocks.
 */
export function buildContinuityContexts(
	blocks: SourceBlock[],
	neighbors: { previous?: SourceBlock[]; next?: SourceBlock[] } = {}
): Map<string, ContinuationContext> {
	const current = candidates(blocks);
	const result = new Map<string, ContinuationContext>();
	if (!current.length) return result;
	const page = current[0]!.block.pageIndex;
	if (current.some(item => item.block.pageIndex !== page)) return result;
	const previous = candidates(neighbors.previous ?? []).filter(item => item.block.pageIndex === page - 1);
	const next = candidates(neighbors.next ?? []).filter(item => item.block.pageIndex === page + 1);
	const groups = [previous, current, next].map(group => group.map(item => ({ ...item } as Node)));
	const pages = [neighbors.previous ?? [], blocks, neighbors.next ?? []].map((list, i) => list.filter(b => b.pageIndex === page + i - 1));
	const extras = groups.map((group, i) => linkPage(group, pages[i]!));
	for (let i = 1; i < groups.length; i++) {
		const a = groups[i - 1]!, b = groups[i]!;
		const before = pageEnd(a, extras[i - 1]!, pages[i - 1]!, 'tail'), after = pageEnd(b, extras[i]!, pages[i]!, 'head');
		if (before && after && crossPageLink(before, after)) {
			before.next = after;
			after.previous = before;
			for (const [node, side] of [[before, i - 1], [after, i]] as const) {
				if (!groups[side]!.includes(node) && !extras[side]!.includes(node)) extras[side]!.push(node);
			}
		}
	}
	const ids = new Map<string, number>();
	const own = [...groups[1]!, ...extras[1]!];
	for (const node of own) ids.set(node.block.id, (ids.get(node.block.id) ?? 0) + 1);
	for (const node of own) {
		if (ids.get(node.block.id) !== 1) continue;
		const before = beforeContext(node), after = afterContext(node);
		if (before || after) result.set(node.block.id, { before, after });
	}
	return result;
}

/** Empty explicit contexts also version the identity after a neighbour failure. */
export function contextualSourceText(block: SourceBlock): string {
	const context = block.continuationContext;
	return context === undefined ?
		block.sourceText :
		JSON.stringify(['PaperMirror.source-continuity.v3', block.sourceText, context.before, context.after, ...(context.identity ? [context.identity] : [])]);
}

/**
 * TRACE P1.2: the sentence links the translator would draw, for evaluation
 * only. `pages` are the structured pages of one document, in page order; a link
 * is [earlier block id, later block id]. Same rules as buildContinuityContexts.
 */
export function continuityLinks(pages: readonly SourceBlock[][]): [string, string][] {
	const links: [string, string][] = [];
	let previousLast: Candidate | undefined;
	let previousPage = -2;
	for (const blocks of pages) {
		const group = candidates(blocks).map(item => ({ ...item } as Node));
		const extra = linkPage(group, blocks);
		const first = pageEnd(group, extra, blocks, 'head');
		if (previousLast && first && first.block.pageIndex === previousPage + 1 && crossPageLink(previousLast, first)) {
			links.push([previousLast.block.id, first.block.id]);
		}
		for (const node of [...group, ...extra]) {
			if (node.next) links.push([node.block.id, node.next.block.id]);
		}
		if (group.length) {
			previousLast = pageEnd(group, extra, blocks, 'tail');
			previousPage = group[0]!.block.pageIndex;
		}
		else {
			previousLast = undefined;
			previousPage = blocks[0]?.pageIndex ?? previousPage + 1;
		}
	}
	return links;
}
