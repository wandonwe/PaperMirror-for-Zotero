import type { SourceBlock } from '../types/models';
import type { Subject, SubjectKind } from './evidenceLayout';
import type { GeometryAudit } from './evidenceGeometry';
import type { IRViolation } from '../ir/documentIR';

export interface Resolution {
	readonly blockId: string;
	readonly baseline: SubjectKind;
	readonly proposed: SubjectKind;
	readonly resolved: SubjectKind;
	readonly status: 'unchanged' | 'deferred' | 'protected' | 'accepted';
	readonly reasons: readonly string[];
}

/** Conservative page-level policy. Only heading/paragraph changes can be
 * accepted in phase 4; this is a shadow decision, never a block mutation. */
export function resolvePageSubjects(
	blocks: readonly SourceBlock[], subjects: readonly Subject[], geometry: GeometryAudit,
	violations: readonly IRViolation[]
): Resolution[] {
	const byId = new Map(subjects.map(s => [s.blockId, s]));
	const contested = new Set(geometry.ownership.filter(o => o.blockIds.length > 1).flatMap(o => o.blockIds));
	const owned = new Set(geometry.ownership.filter(o => o.blockIds.length === 1).map(o => o.blockIds[0]!));
	return blocks.map(b => {
		const s = byId.get(b.id);
		const baseline: SubjectKind = b.isReference ? 'reference'
			: b.tableRow !== undefined && b.tableCol !== undefined ? 'table-cell'
			: b.sourceRegion?.kind === 'page-furniture' ? 'furniture'
			: b.sourceRegion?.kind === 'legend-item' ? 'legend' : b.type;
		const proposed = s?.selected ?? baseline;
		const result = (status: Resolution['status'], reasons: string[], resolved = baseline): Resolution =>
			({ blockId: b.id, baseline, proposed, resolved, status, reasons });
		if (proposed === baseline) return result('unchanged', []);
		if (b.isReference || b.tableId || b.tableRow !== undefined || b.tableCol !== undefined ||
			b.type === 'table' || b.type === 'caption' || b.type === 'title' ||
			b.translationMode === 'preserve' || b.formulaRuns?.length ||
			(b.sourceRegion && b.sourceRegion.kind !== 'body-column'))
			return result('protected', ['protected-source-semantics']);
		if (violations.length) return result('deferred', ['page-ir-violation']);
		if (contested.has(b.id) || !owned.has(b.id)) return result('deferred', ['uncertain-ink-ownership']);
		if (!s || s.ambiguous) return result('deferred', ['ambiguous-candidates']);
		if (!((baseline === 'paragraph' && proposed === 'heading') ||
			(baseline === 'heading' && proposed === 'paragraph')))
			return result('deferred', ['unsupported-role-transition']);
		const winner = s.candidates.find(c => c.kind === proposed);
		if (!winner?.reasons.includes('raw-span-consensus'))
			return result('deferred', ['missing-raw-consensus']);
		if (proposed === 'heading' && (b.sourceText.length > 180 || (b.lineRectsPdf?.length ?? 0) > 3))
			return result('deferred', ['heading-shape-conflict']);
		return result('accepted', ['bounded-role-transition'], proposed);
	});
}
