/**
 * 5.5 · Structure confidence ("hybrid AF", stage 0 — shadow only).
 *
 * The rule-based structure layer is the fast "phase-detect" pass. This module
 * says how sure that pass is about one page, from evidence the pipeline already
 * produces, so a later stage can re-check ONLY the pages (and blocks) it is
 * unsure about. Stage 0 changes nothing: the result goes to diagnostics, and the
 * blocks are exactly what they were.
 *
 * Pure. Numbers and block ids only — never source text — so the result can go
 * through the diagnostics privacy gate as is.
 */
import type { BreakDecision } from './paragraphHeuristics';
import type { SourceBlock } from '../types/models';
import { ROTATED_TABLE_MIN_CHARS } from './spanBlockBuilder';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type ConfidenceSignal =
	/** Break decisions where the evidence disagreed and the margin was ≤ 1. */
	| 'conflict-breaks'
	/** A prose block starting lower-case right under an unfinished block of the same column. */
	| 'fragment'
	/**
	 * One prose paragraph longer than GIANT_CHARS. Measured per paragraph: since
	 * A5 a region keeps its indented paragraph breaks, and a block of four
	 * ordinary paragraphs is not a merged one (TRACE D5: 10 of 13 dev pages
	 * flagged by block length had no missed break).
	 */
	| 'giant'
	/** A sideways table dropped whole (reason 'rotated-table'): none of it is translated (TRACE D5). */
	| 'rotated-table'
	/** A multi-line prose block running across a known column gutter. */
	| 'cross-gutter'
	/** A text block lying largely on an image. */
	| 'over-image'
	/** Replacement, private-use or control characters in prose (not scored; see calibration). */
	| 'encoding'
	/** The document style (body size, gutters) was not available for this page. */
	| 'no-style'
	/**
	 * TRACE 6.0 (C1, external review 4.3) · reading-order suspicion. Diagnostics
	 * only: no points, so the level does not change; the fault is recorded and
	 * calibrated against the gold prose order before anything is routed on it.
	 * order-regression: the next prose block in reading order lies clearly above
	 * the previous one in the same column.
	 */
	| 'order-regression'
	/** A prose block starting lower-case read right after one that ended its sentence. */
	| 'orphan-continuation'
	/** Section numbers or reference numbers going backwards in reading order. */
	| 'numbering-inversion';

/**
 * TRACE P3 (C1): what kind of failure the page probably has — the refiner to
 * send it to. Derived from the signals, plus `table-range`, which has no points
 * (it does not change the level) and only routes.
 */
export type FaultType =
	| 'merged-paragraphs'
	| 'split-paragraph'
	| 'unsure-breaks'
	| 'column-mix'
	| 'text-on-image'
	| 'table-range'
	| 'rotated-table'
	| 'no-style'
	| 'reading-order';

const FAULT_OF: Partial<Record<ConfidenceSignal, FaultType>> = {
	giant: 'merged-paragraphs',
	fragment: 'split-paragraph',
	'conflict-breaks': 'unsure-breaks',
	'cross-gutter': 'column-mix',
	'over-image': 'text-on-image',
	'rotated-table': 'rotated-table',
	'no-style': 'no-style',
	'order-regression': 'reading-order',
	'orphan-continuation': 'reading-order',
	'numbering-inversion': 'reading-order'
};

export interface StructureConfidence {
	level: ConfidenceLevel;
	/** TRACE P3 (C1): the failure types the evidence points at (empty when none). */
	faults: FaultType[];
	/** Sum of the signal points; 0 = nothing suspicious. */
	points: number;
	signals: Partial<Record<ConfidenceSignal, number>>;
	/** Blocks the signals point at (ids only). */
	suspects: string[];
	/** Raw counts, for calibration. */
	stats: { breaks: number; conflictBreaks: number; blocks: number; chars: number; oddChars: number };
}

export interface ConfidenceInput {
	blocks: readonly SourceBlock[];
	breaks: readonly BreakDecision[];
	pageWidth: number;
	bodyFontSize: number;
	/** Gutter x positions from the document style. */
	knownGutters?: readonly number[];
	/** Whether the document style (body size, gutters, furniture) was ready. */
	styleReady: boolean;
	/** Image rectangles in PDF space [x0, y0, x1, y1] (the plugin has them; the corpus tool does not). */
	imageRectsPdf?: readonly [number, number, number, number][];
	/** Characters of the runs the page dropped, by reason (TRACE P1.6 drop records). */
	droppedChars?: Readonly<Partial<Record<string, number>>>;
}

export const GIANT_CHARS = 2500;
/** Points at or above which a page is "low"; between 1 and this, "medium". */
export const LOW_POINTS = 3;
const POINTS: Record<ConfidenceSignal, number> = {
	'conflict-breaks': 1,
	fragment: 1,
	giant: 2,
	'rotated-table': 3,
	'cross-gutter': 1,
	'over-image': 2,
	encoding: 3,
	'no-style': 1,
	// TRACE 6.0 (C1): diagnostics only until calibrated (docs/eval, D5 method).
	'order-regression': 0,
	'orphan-continuation': 0,
	'numbering-inversion': 0
};
const CONFLICT_BREAKS_MIN = 3;
const FRAGMENT_CAP = 3;
const FRAGMENT_MIN_CHARS = 20;
const FRAGMENT_ABOVE_MIN_CHARS = 40;

const isProse = (b: SourceBlock): boolean =>
	(b.translationMode ?? 'translate') === 'translate' && !b.isReference && (b.type === 'paragraph' || b.type === 'unknown' || b.type === 'list');

/** A break where some evidence said "break" and some said "don't", decided by a margin of one. */
export function isConflictBreak(d: BreakDecision): boolean {
	const pos = d.evidence.some(e => e.weight > 0), neg = d.evidence.some(e => e.weight < 0);
	return pos && neg && Math.abs(d.score) <= 1;
}

/** Characters in the longest paragraph of a block's text (paragraphs kept apart by a blank line). */
export function longestParagraph(text: string): number {
	return Math.max(0, ...text.split(/\n\s*\n/).map(p => p.trim().length));
}

const ENDS_SENTENCE = /[.!?:;。！？：；)\]"”’]\s*$/;
const STARTS_LOWER = /^[a-z]/;

function oddChars(text: string): number {
	let n = 0;
	for (const ch of text) {
		const c = ch.codePointAt(0)!;
		if (c === 0xfffd || (c >= 0xe000 && c <= 0xf8ff) || (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d)) n++;
	}
	return n;
}

/**
 * A table whose found extent is probably wrong (2699 p9, 3276 p3, 3285 p3): a
 * line of body prose lies inside its box. Two other tests were tried on the dev
 * set and dropped — a box across a column gutter, a cell holding a sentence —
 * because guideline tables and wide tables set beside text tripped them.
 * Returns the table's cell ids.
 */
function tableRangeSuspects(blocks: readonly SourceBlock[], prose: readonly SourceBlock[]): string[] {
	const tables = new Map<string, SourceBlock[]>();
	for (const b of blocks) if (b.tableId !== undefined) tables.set(b.tableId, [...(tables.get(b.tableId) ?? []), b]);
	const out: string[] = [];
	const bodyProse = prose.filter(b => b.tableId === undefined && b.sourceText.length >= 80);
	for (const cells of tables.values()) {
		const rects = cells.flatMap(c => c.lineRectsPdf ?? []);
		if (!rects.length) continue;
		const box = [
			Math.min(...rects.map(r => r[0])),
			Math.min(...rects.map(r => r[1])),
			Math.max(...rects.map(r => r[2])),
			Math.max(...rects.map(r => r[3]))
		] as const;
		const inside = bodyProse.some(b =>
			(b.lineRectsPdf ?? []).some(([x0, y0, x1, y1]) => {
				const w = Math.min(x1, box[2]) - Math.max(x0, box[0]), h = Math.min(y1, box[3]) - Math.max(y0, box[1]);
				return w > 0 && h > 0 && w * h >= (x1 - x0) * (y1 - y0) * 0.5;
			})
		);
		if (inside) out.push(...cells.map(c => c.id));
	}
	return out;
}

const SECTION_NUMBER = /^(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s+\S/;
// A letter must follow: "10. 1001/jama…" is a DOI broken at a line, not reference 10 (3276 p8).
const REFERENCE_NUMBER = /^\[?(\d{1,4})[.\])]\s+\p{L}/u;
/** Ends a sentence outright (a colon or semicolon may go on in lower case). */
const ENDS_FULL_SENTENCE = /[.!?]["”’)\]]?\s*$/;
/** A first word that is a name or code, not a sentence going on: doi:, http, syngo.CT, mRNA. */
const NOT_A_CONTINUATION = /^(?:doi\b|https?:|www\.|\S*[.:/]\S|\S*[A-Z])/;

/** "3.1.2" → [3, 1, 2]; compared element by element, shorter first on a tie. */
function compareNumbers(a: readonly number[], b: readonly number[]): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
	return a.length - b.length;
}

/**
 * TRACE 6.0 (C1) · evidence that the page's reading order is wrong, from the
 * blocks in reading order. Each list holds pairs of block ids (earlier, later).
 * Pure; ids only.
 */
export function readingOrderSignals(blocks: readonly SourceBlock[], bodyFontSize = 10): { regression: string[]; orphan: string[]; inversion: string[] } {
	const ordered = [...blocks].sort((a, b) => a.order - b.order);
	const prose = ordered.filter(b => isProse(b) && b.boundingBox && b.tableId === undefined);
	const regression: string[] = [], orphan: string[] = [], inversion: string[] = [];
	for (let i = 1; i < prose.length; i++) {
		const a = prose[i - 1]!, b = prose[i]!;
		const ab = a.boundingBox!, bb = b.boundingBox!;
		const overlapX = Math.min(ab.x + ab.width, bb.x + bb.width) - Math.max(ab.x, bb.x);
		// Same column (mostly overlapping in x), and the later block ends clearly above the earlier one starts.
		// Short pieces (a page number, a legend label) are not read in sequence with the prose.
		const long = a.sourceText.length >= FRAGMENT_MIN_CHARS && b.sourceText.length >= FRAGMENT_MIN_CHARS;
		if (long && overlapX > Math.min(ab.width, bb.width) * 0.5 && bb.y + bb.height < ab.y - bodyFontSize) regression.push(a.id, b.id);
		const text = b.sourceText.trimStart();
		if (
			text.length >= FRAGMENT_MIN_CHARS && STARTS_LOWER.test(text) && !NOT_A_CONTINUATION.test(text) &&
			a.sourceText.length >= FRAGMENT_ABOVE_MIN_CHARS && ENDS_FULL_SENTENCE.test(a.sourceText)
		) {
			orphan.push(a.id, b.id);
		}
	}
	const inverted = (list: readonly { id: string; n: number[] }[]) => {
		for (let i = 1; i < list.length; i++) if (compareNumbers(list[i]!.n, list[i - 1]!.n) < 0) inversion.push(list[i - 1]!.id, list[i]!.id);
	};
	inverted(
		ordered.filter(b => b.type === 'heading').flatMap(b => {
			const m = SECTION_NUMBER.exec(b.sourceText.trim());
			return m ? [{ id: b.id, n: m[1]!.split('.').map(Number) }] : [];
		})
	);
	inverted(
		ordered.filter(b => b.isReference).flatMap(b => {
			const m = REFERENCE_NUMBER.exec(b.sourceText.trim());
			return m ? [{ id: b.id, n: [Number(m[1])] }] : [];
		})
	);
	return { regression, orphan, inversion };
}

export function assessPageStructure(input: ConfidenceInput): StructureConfidence {
	const signals: Partial<Record<ConfidenceSignal, number>> = {};
	const suspects = new Set<string>();
	const add = (signal: ConfidenceSignal, n: number, ids: readonly string[] = []): void => {
		if (n <= 0) return;
		signals[signal] = (signals[signal] ?? 0) + n;
		for (const id of ids) suspects.add(id);
	};

	const conflictBreaks = input.breaks.filter(isConflictBreak).length;
	if (conflictBreaks >= CONFLICT_BREAKS_MIN) add('conflict-breaks', 1);

	const prose = input.blocks.filter(b => isProse(b) && b.boundingBox);
	const size = input.bodyFontSize > 0 ? input.bodyFontSize : 10;
	// Fragment: lower-case start, and directly above it in the same column an
	// unfinished prose block — a paragraph that was cut, not a column top.
	const fragments: string[] = [];
	for (const b of prose) {
		// Short pieces (table cells, labels) are not paragraphs; leave them out.
		if (b.sourceText.length < FRAGMENT_MIN_CHARS || !STARTS_LOWER.test(b.sourceText.trimStart())) continue;
		const box = b.boundingBox!;
		const above = prose.find(a => {
			if (a === b || a.sourceText.length < FRAGMENT_ABOVE_MIN_CHARS) return false;
			const ab = a.boundingBox!;
			const overlapX = Math.min(ab.x + ab.width, box.x + box.width) - Math.max(ab.x, box.x);
			const gap = box.y - (ab.y + ab.height);
			return overlapX > Math.min(ab.width, box.width) * 0.5 && gap >= -1 && gap <= size * 2.5;
		});
		if (above && !ENDS_SENTENCE.test(above.sourceText)) fragments.push(b.id, above.id);
	}
	add('fragment', Math.min(FRAGMENT_CAP, fragments.length / 2), fragments);

	const giants = input.blocks.filter(b => isProse(b) && longestParagraph(b.sourceText) > GIANT_CHARS);
	add('giant', giants.length, giants.map(b => b.id));
	if ((input.droppedChars?.['rotated-table'] ?? 0) >= ROTATED_TABLE_MIN_CHARS) add('rotated-table', 1);

	// Two columns merged into one block: some of its lines lie wholly left of a
	// gutter and some wholly right. (A full-width note spans the gutter on every
	// line, and a column block that only seems to cross a mis-estimated gutter
	// has nothing wholly on one side — neither counts.)
	const gutters = input.knownGutters ?? [];
	if (gutters.length) {
		const crossing = prose.filter(b => {
			const lines = b.lineRectsPdf ?? [];
			return lines.length >= 2 && gutters.some(g => lines.some(([, , x1]) => x1 < g - 3) && lines.some(([x0]) => x0 > g + 3));
		});
		add('cross-gutter', crossing.length, crossing.map(b => b.id));
	}

	if (input.imageRectsPdf?.length) {
		const over = input.blocks.filter(b => {
			const lines = b.lineRectsPdf ?? [];
			if (!lines.length) return false;
			let area = 0, covered = 0;
			for (const [x0, y0, x1, y1] of lines) {
				const a = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
				area += a;
				let best = 0;
				for (const [ix0, iy0, ix1, iy1] of input.imageRectsPdf!) {
					const w = Math.min(x1, ix1) - Math.max(x0, ix0), h = Math.min(y1, iy1) - Math.max(y0, iy0);
					if (w > 0 && h > 0) best = Math.max(best, w * h);
				}
				covered += Math.min(a, best);
			}
			return isProse(b) && area > 0 && covered / area > 0.5;
		});
		add('over-image', over.length, over.map(b => b.id));
	}

	// Garbled text, counted only in prose we would translate: math and symbol
	// fonts (formulas, preserved blocks) legitimately map to private-use code points.
	let chars = 0, odd = 0;
	for (const b of input.blocks) {
		if (!isProse(b)) continue;
		chars += b.sourceText.length;
		odd += oddChars(b.sourceText);
	}
	// Calibration (5.5, 40 papers): private-use characters come from inline math
	// fonts, not from garbled text — the one known garbled page (wrongly mapped
	// ordinary letters) has none. So the count is recorded in stats, not scored.

	if (!input.styleReady || !(input.bodyFontSize > 0)) add('no-style', 1);

	const order = readingOrderSignals(input.blocks, size);
	add('order-regression', order.regression.length / 2, order.regression);
	add('orphan-continuation', order.orphan.length / 2, order.orphan);
	add('numbering-inversion', order.inversion.length / 2, order.inversion);

	const faults = new Set<FaultType>();
	for (const signal of Object.keys(signals) as ConfidenceSignal[]) {
		const f = FAULT_OF[signal];
		if (f) faults.add(f);
	}
	const tableSuspects = tableRangeSuspects(input.blocks, prose);
	if (tableSuspects.length) faults.add('table-range');

	let points = 0;
	for (const [signal, n] of Object.entries(signals) as [ConfidenceSignal, number][]) points += POINTS[signal] * n;
	return {
		level: points >= LOW_POINTS ? 'low' : points > 0 ? 'medium' : 'high',
		points,
		signals,
		faults: [...faults],
		suspects: [...suspects, ...tableSuspects.filter(id => !suspects.has(id))],
		stats: { breaks: input.breaks.length, conflictBreaks, blocks: input.blocks.length, chars, oddChars: odd }
	};
}
