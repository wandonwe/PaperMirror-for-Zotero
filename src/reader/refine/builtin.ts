/**
 * TRACE P3 · the refiners the plugin ships, and which of them run. A refiner
 * runs by default once it has passed the dev set, the validation set and acceptance
 * on a real device (DEFAULT_REFINERS). The hidden preference
 * `bilingualReader.refiners` (a comma list of refiner ids) overrides the list:
 * an acceptance run names the ones it tests, an empty value turns all off.
 */
import { makeRefinerSet, type RefinerSet } from './registry';
import { figureLabelRefiner } from './figureLabels';
import { rotatedTableRefiner } from './rotatedTable';
import { tableSpillRefiner } from './tableSpill';
import { vectorFigureRefiner } from './vectorFigures';
import type { RefineMode, Refiner } from './types';

// vector-figures first: a plot read as a table must not be "fixed" as a table before it is recognised as a figure.
export const BUILTIN_REFINERS: readonly Refiner[] = [vectorFigureRefiner, tableSpillRefiner, rotatedTableRefiner, figureLabelRefiner];

/**
 * On by default (6.0, user decision 2026-12-06 after the validation set, then called the blind set):
 * - table-spill: dev table recall 61.3 -> 71.0%; validation set small gain, nothing worse.
 * - rotated-table: dev block F1 +6.7, lost characters 1.4 -> 0%; device-accepted
 *   (2897 p15, 3386 p9); the validation set has no sideways table and is unchanged.
 * vector-figures (C2) is off: shadow diagnostics first (TRACE 6.0 week 3).
 * figure-labels stays off until the dev and validation annotations agree that labels
 * inside a figure are content.
 */
export const DEFAULT_REFINERS: readonly string[] = ['table-spill', 'rotated-table'];

/** "rotated-table, table-spill" → the known ids, in order; unknown ids are left out. */
export function parseRefinerList(value: unknown): string[] {
	if (typeof value !== 'string') return [];
	const known = new Set(BUILTIN_REFINERS.map(r => r.id));
	return [...new Set(value.split(',').map(s => s.trim()).filter(id => known.has(id)))];
}

/**
 * The built-in refiners, the listed ones enabled, and the page mode to run
 * them in. Each caller keeps its own (TRACE 6.0 B2): nothing global changes.
 */
export function builtinRefiners(enabled: readonly string[]): { refiners: RefinerSet; mode: RefineMode } {
	const on = new Set(enabled);
	return { refiners: makeRefinerSet(BUILTIN_REFINERS.map(refiner => ({ refiner, enabled: on.has(refiner.id) }))), mode: on.size ? 'on' : 'off' };
}
