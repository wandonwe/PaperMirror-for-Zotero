/**
 * TRACE P3 · the refiners the plugin ships, and which of them run. Each is off
 * until it has passed the dev set, the blind set and acceptance on a real
 * device; the hidden preference `bilingualReader.refiners` (a comma list of
 * refiner ids) turns chosen ones on for that acceptance run.
 */
import { clearRefiners, registerRefiner } from './registry';
import { figureLabelRefiner } from './figureLabels';
import { rotatedTableRefiner } from './rotatedTable';
import { tableSpillRefiner } from './tableSpill';
import type { RefineMode, Refiner } from './types';

export const BUILTIN_REFINERS: readonly Refiner[] = [tableSpillRefiner, rotatedTableRefiner, figureLabelRefiner];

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
