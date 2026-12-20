/**
 * TRACE 6.0 (iOS M5a): how the app structures pages — with the refiners the
 * plugin's TextExtractor runs by default (DEFAULT_REFINERS: table-spill,
 * rotated-table), the same `refiners` preference overriding them. Before
 * M5a the app ran none, so its blocks (and cache keys) differed from the
 * plugin's on pages those refiners change.
 */
import { builtinRefiners, DEFAULT_REFINERS, parseRefinerList } from '../reader/refine/builtin';
import { getPref } from '../utils/prefs';
import type { StructureOptions } from '../reader/pdfDocumentStructure';

export function structureOptions(): StructureOptions & { enabled: string[] } {
	const enabled = parseRefinerList(getPref('refiners', DEFAULT_REFINERS.join(',')));
	const { refiners, mode } = builtinRefiners(enabled);
	// M5b: "translate references" as in the plugin (TextExtractor includeReferences).
	return { refine: mode, refiners, enabled, includeReferences: getPref<boolean>('translateReferences', true) !== false };
}
