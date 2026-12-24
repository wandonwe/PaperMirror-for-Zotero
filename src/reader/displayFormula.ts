import type { SpanItem } from './spanTypes';
import type { SourceBlock } from '../types/models';
import { spanIdsOf, withSpanIds } from './spanProvenance';

// Some legacy PDF math fonts expose minus/brackets/equality as control codes
// and ¼. Separate these display equations BEFORE paragraph/column grouping.
// Ordinary prose (including sentences about formulas) is never a candidate.
const legacy = /[\u0001\u0012\u0013]/;
function mathFragment(item: SpanItem): boolean {
	const text = item.text.trim();
	if (!text || text.length > 120 || /[一-鿿.!?;:]/.test(text)) return false;
	const words = text.match(/[A-Za-z]+/g) ?? [];
	return words.every(w => w.length <= 2 || /^(Pri|Air|sin|cos|tan|log|exp|lim|max|min)$/i.test(w))
		&& (legacy.test(text) || /[=¼+−∑∫√()]/.test(text) || words.length <= 3);
}

export function separateDisplayFormulas(items: SpanItem[], pageIndex: number, pageHeight: number): { rest: SpanItem[]; blocks: SourceBlock[] } {
	const candidates = items.filter(mathFragment), claimed = new Set<SpanItem>();
	const blocks: SourceBlock[] = [];
	for (const seed of candidates.filter(i => legacy.test(i.text))) {
		if (claimed.has(seed)) continue;
		const group = new Set([seed]);
		// Only local connected glyphs; never use a page-wide row envelope, which
		// could swallow a neighbouring column or an unrelated figure label.
		for (let changed = true; changed;) {
			changed = false;
			for (const item of candidates) {
				if (group.has(item) || claimed.has(item)) continue;
				const seedY = (seed.rect[1] + seed.rect[3]) / 2, itemY = (item.rect[1] + item.rect[3]) / 2;
				if (Math.abs(seedY - itemY) > 2.5 * Math.max(seed.fontSize ?? 8, item.fontSize ?? 8)) continue;
				if (
					[...group].some(other => {
						const em = Math.max(item.fontSize ?? 8, other.fontSize ?? 8);
						const a = item.rect, b = other.rect;
						const dx = Math.max(0, a[0] - b[2], b[0] - a[2]);
						const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
						return dx <= em * 2 && dy <= em * 1.2;
					})
				) {
					group.add(item);
					changed = true;
				}
			}
		}
		const members = [...group].sort((a, b) => b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
		const text = members.map(i => i.text).join(' ');
		// A broken bracket alone is insufficient evidence of a display equation.
		if (!/[=¼]/.test(text) || (text.match(/[=¼\u0001+−]/g) ?? []).length < 2) continue;
		members.forEach(i => claimed.add(i));
		blocks.push(formulaBlock(members, `page-${pageIndex}-formula-${blocks.length}`, pageIndex, pageHeight, blocks.length));
	}
	return { rest: items.filter(i => !claimed.has(i)), blocks };
}

export function formulaBlock(members: readonly SpanItem[], id: string, pageIndex: number, pageHeight: number, order: number): SourceBlock {
	const rect: [number, number, number, number] = [
		Math.min(...members.map(i => i.rect[0])),
		Math.min(...members.map(i => i.rect[1])),
		Math.max(...members.map(i => i.rect[2])),
		Math.max(...members.map(i => i.rect[3]))
	];
	return {
		id,
		pageIndex,
		order,
		type: 'unknown',
		sourceText: members.map(i => i.text).join(' '),
		translationMode: 'preserve',
		preserveReason: 'display-formula',
		lineRectsPdf: members.map(i => [...i.rect]),
		...withSpanIds(spanIdsOf([...members])),
		fontSize: Math.max(...members.map(i => i.fontSize ?? 8)),
		boundingBox: { x: rect[0], y: pageHeight - rect[3], width: rect[2] - rect[0], height: rect[3] - rect[1] }
	};
}

const EQUATION_NUMBER = /^\(\s*(?:[A-Z]\.?)?\d{1,3}(?:[.\u2010-\u2015-]\d{1,3})?[a-z]?\s*\)$/;
const RELATION = /[=\u2248\u2261\u2264\u2265\u223c\u221d\u2190-\u21ff<>]/;
const FUNCTION = /^(?:var|cov|det|sin|cos|tan|cot|sinh|cosh|tanh|log|ln|exp|lim|max|min|sup|inf|arg|argmax|argmin|diag|tr|mod|sgn|erf|std|corr|rank)$/i;
/** Two-letter words of running text: a run that holds one is prose, not symbols. */
const SMALL_WORD = /(?:^|\s)(?:of|in|is|to|we|as|by|or|if|at|an|on|be|it|no|so|do|and|the|for)(?=\s|$|[,.])/i;

/** A run of symbols: single letters, numbers, operators, function names; a word only as a small subscript ("Water", "measured"). */
function symbols(item: SpanItem, body: number): boolean {
	const text = item.text.trim();
	if (!text || text.length > 80 || /[\u4e00-\u9fff!?]/.test(text) || SMALL_WORD.test(text)) return false;
	if (/[;:]$/.test(text) || /\.\s/.test(text)) return false;
	const small = (item.fontSize ?? body) <= body * 0.82;
	return (text.match(/\p{L}+/gu) ?? []).every(w => w.length <= 2 || FUNCTION.test(w) || (small && w.length <= 12));
}

/**
 * 5.7 (3132 p4): a display equation with its number, "(5)", at the end of the
 * row. The number is the evidence; the equation is the symbols connected to
 * each other on its row, up to two and a half lines high (a fraction, a sum, a
 * two-row matrix). Left among the text its pieces joined the paragraphs above
 * and below, and were taken for the cells of a table over the whole page
 * (pagePipeline lays such a page out again without them). An equation touching
 * a word of prose is left alone.
 */
export function numberedEquations(items: readonly SpanItem[]): { number: SpanItem; members: SpanItem[] }[] {
	const found: { number: SpanItem; members: SpanItem[] }[] = [], used = new Set<SpanItem>();
	const middle = (i: SpanItem) => (i.rect[1] + i.rect[3]) / 2;
	for (const number of items.filter(i => EQUATION_NUMBER.test(i.text.trim()))) {
		const em = Math.max(6, number.fontSize ?? 9), y = middle(number);
		// The end of a row: nothing right of the number until the next column's text.
		if (items.some(i => i !== number && i.rect[0] >= number.rect[2] - 1 && i.rect[0] - number.rect[2] < em * 0.8 && Math.abs(middle(i) - y) < em * 0.6)) {
			continue;
		}
		const near = items.filter(i => i !== number && !used.has(i) && i.rect[2] <= number.rect[0] + 1 && Math.abs(middle(i) - y) <= em * 2.6);
		const row = near.filter(i => Math.abs(middle(i) - y) <= em * 1.3).sort((a, b) => b.rect[2] - a.rect[2]);
		const seed = row[0];
		// A number in running text ("…as in (5)") has a word right beside it.
		if (!seed || !symbols(seed, em) || number.rect[0] - seed.rect[2] < em * 1.2) continue;
		const candidates = near.filter(i => symbols(i, em)), group = new Set([seed]);
		for (let changed = true; changed;) {
			changed = false;
			for (const item of candidates) {
				if (group.has(item)) continue;
				const a = item.rect;
				if ([...group].some(({ rect: b }) => Math.max(0, a[0] - b[2], b[0] - a[2]) <= em * 2 && Math.max(0, a[1] - b[3], b[1] - a[3]) <= em * 0.6)) {
					group.add(item);
					changed = true;
				}
			}
		}
		const members = [...group].sort((a, b) => b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
		const text = members.map(i => i.text).join(' ');
		if (!RELATION.test(text) || text.replace(/\s/g, '').length < 5) continue;
		// Prose on the equation's own rows, touching it: a sentence with a formula in it.
		const box = [
			Math.min(...members.map(i => i.rect[0])),
			Math.min(...members.map(i => i.rect[1])),
			Math.max(...members.map(i => i.rect[2])),
			Math.max(...members.map(i => i.rect[3]))
		] as const;
		const touched = items.some(i =>
			!group.has(i) && i !== number && i.text.trim() && !symbols(i, em)
			&& middle(i) > box[1] + em * 0.2 && middle(i) < box[3] - em * 0.2 && i.rect[0] < box[2] + em && i.rect[2] > box[0] - em
		);
		if (touched) continue;
		members.forEach(i => used.add(i));
		found.push({ number, members });
	}
	return found;
}
