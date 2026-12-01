import type { PageStructure } from './pagePipeline';
import type { Resolution } from './evidenceResolver';
import { validatePageIR } from '../ir/documentIR';

export interface ExperimentalOutput {
	readonly output: PageStructure;
	readonly changedIds: readonly string[];
	readonly fallback: boolean;
	readonly reason?: string;
}

/** Offline opt-in only. Change block type, never source content, placement,
 * ordering, ownership, translation policy, or cached module identity. */
export function applyEvidenceOutput(baseline: PageStructure, resolutions: readonly Resolution[], pageIndex: number): ExperimentalOutput {
	const fallback = (reason: string): ExperimentalOutput => ({output: baseline, changedIds: [], fallback: true, reason});
	const accepted = resolutions.filter(r => r.status === 'accepted');
	if (!accepted.length) return {output: baseline, changedIds: [], fallback: false};
	if (validatePageIR({pageIndex, blocks: baseline.blocks}).length) return fallback('invalid-baseline');
	const byId = new Map(accepted.map(r => [r.blockId,r]));
	if (byId.size !== accepted.length) return fallback('duplicate-decision');
	const changedIds: string[] = [];
	const blocks = baseline.blocks.map(b => {
		const r = byId.get(b.id);
		if (!r) return b;
		if (r.baseline !== b.type || !((b.type === 'paragraph' && r.resolved === 'heading') ||
			(b.type === 'heading' && r.resolved === 'paragraph')) ||
			b.moduleId || b.isReference || b.tableId || b.tableRow !== undefined || b.tableCol !== undefined ||
			b.translationMode === 'preserve' || b.formulaRuns?.length || b.placeholders?.length ||
			(b.sourceRegion && b.sourceRegion.kind !== 'body-column')) return b;
		changedIds.push(b.id);
		return {...b, type: r.resolved};
	});
	if (changedIds.length !== accepted.length) return fallback('unsafe-or-missing-decision');
	if (validatePageIR({pageIndex, blocks}).length) return fallback('invalid-experimental-output');
	return {output: {...baseline, blocks}, changedIds, fallback: false};
}
