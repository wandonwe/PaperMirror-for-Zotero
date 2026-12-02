/**
 * 5.5 · Text conservation audit (diagnostics only).
 *
 * Every visible text span on a page should end up in exactly one output block.
 * This counts the spans that no block's line ink covers ("unowned") and the
 * spans that more than one block's line ink covers ("multiply owned"). It reads
 * the structure result and changes nothing.
 *
 * Ownership is judged by line rectangles (`lineRectsPdf`), not block bounding
 * boxes: a region box is large enough to "own" unrelated text beside it.
 *
 * Pure. Span indices and counts only — never source text — so the result can be
 * written next to the corpus fingerprints and go through the diagnostics gate.
 *
 * Ported from the evidence-driven-layout experiment (`auditGeometry`, archived
 * at 2eba53f) after the independent audit of 2026-12-01.
 */
import type { SourceBlock } from '../types/models';

type Rect = readonly [number, number, number, number];

export interface ConservationSpan {
	text: string;
	rect: Rect;
}

export interface ConservationAudit {
	/** Spans with visible text and a usable rectangle (the denominator). */
	spans: number;
	/** Indices (into the page's items) of spans no block covers. */
	unowned: number[];
	/** Indices of spans covered by two or more blocks. */
	multiplyOwned: number[];
	/** Characters in the unowned spans (whitespace excluded). */
	unownedChars: number;
}

/** Share of the span's area a line rectangle must cover to own it. */
export const OWNERSHIP_OVERLAP = 0.8;

const usable = (r: Rect): boolean => r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1];

/** Fraction of `a`'s area that lies inside `b`. */
function covered(a: Rect, b: Rect): number {
	const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
	const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
	if (w <= 0 || h <= 0) return 0;
	return (w * h) / ((a[2] - a[0]) * (a[3] - a[1]));
}

export function auditConservation(items: readonly ConservationSpan[], blocks: readonly SourceBlock[]): ConservationAudit {
	const lines: { rect: Rect; owner: number }[] = [];
	blocks.forEach((b, owner) => {
		for (const r of b.lineRectsPdf ?? []) if (usable(r)) lines.push({ rect: r, owner });
	});
	// Sorted by bottom edge so each span only scans lines that can reach it.
	lines.sort((p, q) => p.rect[1] - q.rect[1]);

	let spans = 0, unownedChars = 0;
	const unowned: number[] = [], multiplyOwned: number[] = [];
	items.forEach((item, index) => {
		const chars = item.text.replace(/\s+/g, '').length;
		if (!chars || !usable(item.rect)) return;
		spans++;
		const owners = new Set<number>();
		for (const line of lines) {
			if (line.rect[1] >= item.rect[3]) break;
			if (line.rect[3] <= item.rect[1] || owners.has(line.owner)) continue;
			if (covered(item.rect, line.rect) >= OWNERSHIP_OVERLAP) owners.add(line.owner);
		}
		if (owners.size === 0) {
			unowned.push(index);
			unownedChars += chars;
		}
		else if (owners.size > 1) multiplyOwned.push(index);
	});
	return { spans, unowned, multiplyOwned, unownedChars };
}
