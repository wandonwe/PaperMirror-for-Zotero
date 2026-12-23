/**
 * TRACE 6.0 · mechanical checks of an annotated page against SPEC.md rules the
 * blank retest (2026-12-19) showed being missed: a run-in heading split off its
 * paragraph (§3.1 4), a figure's legend typed as caption (rule 7), a "Table 1"
 * line typed as paragraph, and a figure, table or caption out of top-edge order
 * in its column (§3.3). Each finding is a candidate for review, not a verdict.
 */
import type { GoldBlock, GoldPage } from './gold';

type Rect = readonly [number, number, number, number];
export interface LintRun {
	text: string;
	rect: Rect;
}
export type LintKind = 'run-in-heading' | 'legend-as-caption' | 'title-as-paragraph' | 'float-order';
export interface LintFinding {
	kind: LintKind;
	blocks: string[];
	text: string;
}

const CAPTION_START = /^(Fig|FIG|Table|TABLE|F I G|T A B|Supplement|Note|Abbrev|Data|Values|\*|†|‡|图|表)/;
const TITLE_START = /^(Table|TABLE|Fig\.?|Figure|FIGURE)\s*\d+[.:\s]\s*\S/;
/** A sentence that only cites a table or figure ("Table 2 and Supplemental Table 3 show …") is body text. */
const CITATION = /^(Table|Fig\.?|Figure)\s*\d+\s+(and|or|shows?|lists?|summari[sz]es|presents?|gives?|displays?|illustrates?)\b/i;

const isFloat = (b: GoldBlock) => b.type === 'caption' || b.type === 'table' || b.type === 'figure-label';

export function lintGoldPage(gold: GoldPage, runs: readonly LintRun[]): LintFinding[] {
	const blocks = gold.blocks.filter(b => b.spans.length && b.spans.every(s => runs[s]));
	const box = (b: GoldBlock): Rect => {
		const r = b.spans.map(s => runs[s]!.rect);
		return [Math.min(...r.map(x => x[0])), Math.min(...r.map(x => x[1])), Math.max(...r.map(x => x[2])), Math.max(...r.map(x => x[3]))];
	};
	const text = (b: GoldBlock) => b.spans.map(s => runs[s]!.text).join(' ').replace(/\s+/g, ' ').trim();
	const out: LintFinding[] = [];

	// §3.1 (4): a heading whose last line is the paragraph's first line.
	for (let i = 0; i + 1 < blocks.length; i++) {
		const a = blocks[i]!, n = blocks[i + 1]!;
		if (a.type !== 'heading' || n.type !== 'paragraph') continue;
		const ra = runs[a.spans[a.spans.length - 1]!]!.rect, rn = runs[n.spans[0]!]!.rect;
		if (Math.abs(ra[1] - rn[1]) < 1.5 && rn[0] >= ra[2] - 1) out.push({ kind: 'run-in-heading', blocks: [a.id, n.id], text: text(a) });
	}

	// Rule 7: a caption lying among the figure's labels is legend text.
	const labels = blocks.filter(b => b.type === 'figure-label').map(box);
	if (labels.length >= 2) {
		const hull: Rect = [
			Math.min(...labels.map(l => l[0])),
			Math.min(...labels.map(l => l[1])),
			Math.max(...labels.map(l => l[2])),
			Math.max(...labels.map(l => l[3]))
		];
		for (const b of blocks) {
			if (b.type !== 'caption' || CAPTION_START.test(text(b))) continue;
			const [x0, y0, x1, y1] = box(b);
			if (x0 >= hull[0] - 10 && x1 <= hull[2] + 10 && y0 >= hull[1] - 10 && y1 <= hull[3] + 10) {
				out.push({ kind: 'legend-as-caption', blocks: [b.id], text: text(b) });
			}
		}
	}

	// A table or figure title typed as body text.
	for (const b of blocks) {
		const t = text(b);
		if (b.type === 'paragraph' && TITLE_START.test(t) && !CITATION.test(t)) out.push({ kind: 'title-as-paragraph', blocks: [b.id], text: t });
	}

	// §3.3: in one column, the next group starts clearly above the previous one, and one of them is a float.
	// A table's cells, or a figure's labels, count as one group.
	const groups: GoldBlock[][] = [];
	for (const b of blocks) {
		const last = groups[groups.length - 1];
		if (last && last[0]!.type === b.type && (b.type === 'table' || b.type === 'figure-label')) last.push(b);
		else groups.push([b]);
	}
	const gbox = (g: GoldBlock[]): Rect => {
		const r = g.map(box);
		return [Math.min(...r.map(x => x[0])), Math.min(...r.map(x => x[1])), Math.max(...r.map(x => x[2])), Math.max(...r.map(x => x[3]))];
	};
	for (let i = 0; i + 1 < groups.length; i++) {
		const A = groups[i]!, B = groups[i + 1]!;
		if (!isFloat(A[0]!) && !isFloat(B[0]!)) continue;
		const a = gbox(A), b = gbox(B);
		const overlap = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
		// PDF space: a larger y is higher on the page.
		if (overlap > 0.5 * Math.min(a[2] - a[0], b[2] - b[0]) && b[3] > a[3] + 12) {
			out.push({ kind: 'float-order', blocks: [A[0]!.id, B[0]!.id], text: `${text(A[0]!).slice(0, 30)} → ${text(B[0]!).slice(0, 30)}` });
		}
	}
	return out;
}
