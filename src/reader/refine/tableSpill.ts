/**
 * TRACE P3 (C4) · table range: a table whose found grid runs on into the next
 * column of body text. The rows of a table set in one column line up with the
 * lines of the column beside it, so the grid takes each of those lines as a
 * cell of one more table column (2699 p9: "and CT delayed enhancement did…",
 * "DISCUSSION", "AMPLIFiED is a prospective…"; 3276 p3 and 3285 p3 alike).
 *
 * The refiner gives those lines back to the text: a table column whose cells
 * all lie in another body column than the rest of the table, and read as
 * prose, becomes paragraphs again — a short line in capitals becomes a
 * heading. It runs only where confidence reports a table-range fault.
 */
import type { SourceBlock } from '../../types/models';
import type { RefineInput, RefineProposal, SingleRefiner, Rect } from './types';

const WORDS = /\p{L}{2,}/gu;

function majority<T>(xs: T[]): T | undefined {
	const n = new Map<T, number>();
	for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
	return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** The cells of one table column that spill into another body column, in reading order. */
export function spilledColumn(input: RefineInput): SourceBlock[] | null {
	const tables = new Map<string, SourceBlock[]>();
	for (const b of input.blocks) if (b.tableId !== undefined && b.tableCol !== undefined) tables.set(b.tableId, [...(tables.get(b.tableId) ?? []), b]);
	for (const cells of tables.values()) {
		const home = majority(cells.map(c => c.column ?? -1));
		const byCol = new Map<number, SourceBlock[]>();
		for (const c of cells) byCol.set(c.tableCol!, [...(byCol.get(c.tableCol!) ?? []), c]);
		for (const col of byCol.values()) {
			if (col.length < 3 || col.length === cells.length) continue;
			const elsewhere = col.every(c => typeof c.column === 'number' && c.column >= 0 && c.column !== home);
			if (!elsewhere) continue;
			// Prose: most cells carry four words or more; numbers and labels do not.
			const prose = col.filter(c => (c.sourceText.match(WORDS) ?? []).length >= 4).length;
			if (prose < col.length * 0.6) continue;
			return [...col].sort((a, b) => input.blocks.indexOf(a) - input.blocks.indexOf(b));
		}
	}
	return null;
}

const isHeadingLine = (t: string): boolean => t.trim().length <= 40 && /^[\p{Lu}\d][\p{Lu}\d\s,:&/–-]+$/u.test(t.trim()) && /\p{Lu}{3}/u.test(t);

function joinLines(lines: string[]): string {
	let text = '';
	for (const l of lines.map(x => x.trim())) {
		if (!text) text = l;
		else if (/\p{Ll}-$/u.test(text)) text = text.slice(0, -1) + l;
		else text += ' ' + l;
	}
	return text;
}

/** An unfinished line right above one that opens in lower case. */
function runsOn(above: SourceBlock, below: SourceBlock): boolean {
	const a = above.boundingBox, b = below.boundingBox;
	if (!a || !b || b.y - (a.y + a.height) > (above.fontSize || a.height) * 1.2) return false;
	return !/[.!?:;][)\]"”’]*$/.test(above.sourceText.trim()) && /^\p{Ll}/u.test(below.sourceText.trim());
}

/** Whether a REFERENCES heading stands above the cell: its entries stay apart. */
const referencesOpen = (col: readonly SourceBlock[], cell: SourceBlock): boolean =>
	col.slice(0, col.indexOf(cell)).some(c => /^references?$/i.test(c.sourceText.trim()));

export const tableSpillRefiner: SingleRefiner = {
	id: 'table-spill',
	// 2: the restored blocks own their body column (B1), so cached pages built with 1 are rebuilt.
	// 3: a sentence is not cut between cells of several lines (3276 p3).
	version: 3,
	applies: input => input.confidence.faults?.includes('table-range') ?? false,
	refine: (input): RefineProposal | null => {
		const col = spilledColumn(input);
		if (!col) return null;
		// Group the lines into paragraphs; a capitalised short line stands alone as a heading.
		// A cell of several lines is already a unit (a reference entry, 3035 p6); single lines run on.
		const single = (c: SourceBlock) => (c.lineRectsPdf?.length ?? 1) <= 1;
		// Unless the sentence itself runs on: 3276 p3 came out as four pieces, cut mid-phrase ("more than 20" | "years of
		// experience"), and two of them were translated with the same clause.
		const groups: SourceBlock[][] = [];
		for (const c of col) {
			const last = groups[groups.length - 1];
			const tail = last?.[last.length - 1];
			const apart = !last || !tail || isHeadingLine(c.sourceText) || isHeadingLine(tail.sourceText);
			if (apart || !((single(c) && single(tail!)) || (!referencesOpen(col, c) && runsOn(tail!, c)))) groups.push([c]);
			else last.push(c);
		}
		const first = col[0]!;
		const blocks: SourceBlock[] = groups.map((g, k) => {
			const lines = g.flatMap(c => (c.lineRectsPdf ?? []) as Rect[]);
			const xs = lines.map(r => r[0]), ys = lines.map(r => r[1]), xe = lines.map(r => r[2]), ye = lines.map(r => r[3]);
			const heading = g.length === 1 && isHeadingLine(g[0]!.sourceText);
			const references = groups.slice(0, k).some(h => h.length === 1 && /^references?$/i.test(h[0]!.sourceText.trim()));
			return {
				...(references && !heading ? { isReference: true } : {}),
				id: `${first.id}-text-${k}`,
				pageIndex: first.pageIndex,
				order: first.order,
				type: heading ? 'heading' : 'paragraph',
				sourceText: joinLines(g.map(c => c.sourceText)),
				sourceSpanIds: [...new Set(g.flatMap(c => c.sourceSpanIds ?? []))].sort((a, b) => a - b),
				lineRectsPdf: lines,
				fontSize: g[0]!.fontSize,
				column: g[0]!.column,
				boundingBox: {
					x: Math.min(...xs),
					y: input.pageHeight - Math.max(...ye),
					width: Math.max(...xe) - Math.min(...xs),
					height: Math.max(...ye) - Math.min(...ys)
				}
			} as SourceBlock;
		});
		return {
			scope: [...new Set(col.flatMap(c => c.sourceSpanIds ?? []))],
			blocks,
			note: `${col.length} cells of a spilled table column -> ${blocks.length} text blocks`
		};
	}
};
