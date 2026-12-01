/**
 * TRACE P1.6 · span provenance.
 *
 * Every text run that enters the structure pipeline carries `sid`, its index in
 * the page's item list. Every block built from runs records the ids it was made
 * from (`SourceBlock.sourceSpanIds`), so "which text went where" is exact
 * instead of guessed from geometry. Diagnostics only: the field takes no part
 * in translation text, cache keys or layout.
 */
import type { SourceBlock } from '../types/models';

interface WithSid {
	sid?: number;
}

/** Gives each run its index as `sid` (runs that already have one keep it). */
export function assignSpanIds<T extends WithSid>(items: readonly T[]): T[] {
	return items.map((item, index) => (item.sid === undefined ? { ...item, sid: index } : item));
}

/** Sorted, unique span ids of the given runs; undefined when none carry one. */
export function spanIdsOf(items: Iterable<WithSid>): number[] | undefined {
	const ids = new Set<number>();
	for (const item of items) if (item.sid !== undefined) ids.add(item.sid);
	return ids.size ? [...ids].sort((a, b) => a - b) : undefined;
}

/** Span ids of the runs on the given lines. */
export function lineSpanIds(lines: Iterable<{ items: readonly WithSid[] }>): number[] | undefined {
	const items: WithSid[] = [];
	for (const line of lines) items.push(...line.items);
	return spanIdsOf(items);
}

/** The union of the blocks' span ids (a merge keeps every source). */
export function mergedSpanIds(blocks: Iterable<Pick<SourceBlock, 'sourceSpanIds'>>): number[] | undefined {
	const ids = new Set<number>();
	for (const b of blocks) for (const id of b.sourceSpanIds ?? []) ids.add(id);
	return ids.size ? [...ids].sort((a, b) => a - b) : undefined;
}

/** `{ sourceSpanIds }` when there are ids, `{}` otherwise — for spreading into a block literal. */
export function withSpanIds(ids: number[] | undefined): { sourceSpanIds?: number[] } {
	return ids?.length ? { sourceSpanIds: ids } : {};
}

/** Why a run was deliberately left out of every block. */
export type DropReason =
	| 'collapsed-copy'
	| 'watermark'
	| 'rotated-table'
	| 'sideways'
	| 'inside-image'
	| 'decorative-rule'
	/** Publisher boilerplate (copyright, licence, "personal use only"). */
	| 'boilerplate'
	/** A one-character paragraph outside any table grid (a stray glyph). */
	| 'fragment'
	/** A table line on a reference page when references are excluded. */
	| 'reference-excluded';

export interface DropRecord {
	sid: number;
	reason: DropReason;
}

let dropObserver: ((record: DropRecord) => void) | null = null;

/** Runs `build` while recording every deliberate drop (diagnostics; the build is unchanged). */
export function observeDrops<T>(observe: (record: DropRecord) => void, build: () => T): T {
	const previous = dropObserver;
	dropObserver = observe;
	try {
		return build();
	}
	finally {
		dropObserver = previous;
	}
}

/** Notes the given runs as dropped for `reason`. */
export function noteDropped(items: Iterable<WithSid>, reason: DropReason): void {
	if (!dropObserver) return;
	for (const item of items) if (item.sid !== undefined) dropObserver({ sid: item.sid, reason });
}

/** Returns `after`, noting every run of `before` it no longer contains as dropped for `reason`. */
export function keptAfter<T extends WithSid>(before: readonly T[], after: T[], reason: DropReason): T[] {
	if (dropObserver && after.length !== before.length) {
		const kept = new Set(after);
		noteDropped(before.filter(i => !kept.has(i)), reason);
	}
	return after;
}
