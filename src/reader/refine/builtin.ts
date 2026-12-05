/**
 * TRACE P3 · the refiners the plugin ships, and which of them run. A refiner
 * runs by default once it has passed the dev set, the blind set and acceptance
 * on a real device (DEFAULT_REFINERS). The hidden preference
 * `bilingualReader.refiners` (a comma list of refiner ids) overrides the list:
 * an acceptance run names the ones it tests, an empty value turns all off.
 */
import { clearRefiners, registerRefiner } from './registry';
import { figureLabelRefiner } from './figureLabels';
import { rotatedTableRefiner } from './rotatedTable';
import { tableSpillRefiner } from './tableSpill';
import type { RefineMode, Refiner } from './types';

export const BUILTIN_REFINERS: readonly Refiner[] = [tableSpillRefiner, rotatedTableRefiner, figureLabelRefiner];

/**
 * On by default (6.0, user decision 2026-12-06 after the blind set):
 * - table-spill: dev table recall 61.3 -> 71.0%; blind set small gain, nothing worse.
 * - rotated-table: dev block F1 +6.7, lost characters 1.4 -> 0%; device-accepted
 *   (2897 p15, 3386 p9); the blind set has no sideways table and is unchanged.
 * figure-labels stays off until the dev and blind annotations agree that labels
 * inside a figure are content.
 */
export const DEFAULT_REFINERS: readonly string[] = ['table-spill', 'rotated-table'];

/** "rotated-table, table-spill" → the known ids, in order; unknown ids are left out. */
export function parseRefinerList(value: unknown): string[] {
	if (typeof value !== 'string') return [];
	const known = new Set(BUILTIN_REFINERS.map(r => r.id));
	return [...new Set(value.split(',').map(s => s.trim()).filter(id => known.has(id)))];
}

/** Registers the built-in refiners, the listed ones enabled; the page mode to run them in. */
export function configureRefiners(enabled: readonly string[]): RefineMode {
	clearRefiners();
	const on = new Set(enabled);
	for (const r of BUILTIN_REFINERS) registerRefiner(r, { enabled: on.has(r.id) });
	return on.size ? 'on' : 'off';
}
