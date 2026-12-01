import type { SourceBlock } from '../types/models';
import type { GeometryAudit } from './evidenceGeometry';
import type { Subject } from './evidenceTypes';
import type { Resolution } from './evidenceResolver';

export interface Refinement {
	readonly blockId: string;
	readonly status: 'supported' | 'contradicted' | 'insufficient';
	readonly reasons: readonly string[];
}
/** Second-pass spatial check, diagnostic only. Avoid recycling the same
 * font votes as independent evidence. Use surrounding same-column ink. */
export function refineDeferred(blocks: readonly SourceBlock[], subjects: readonly Subject[], resolutions: readonly Resolution[], geometry: GeometryAudit, bodySize: number): Refinement[] {
	const byId = new Map(subjects.map(s => [s.blockId,s]));
	const deferred = new Set(resolutions.filter(r => r.status === 'deferred' && r.reasons.includes('ambiguous-candidates')).map(r => r.blockId));
	const contested = new Set(geometry.ownership.filter(o => o.blockIds.length > 1).flatMap(o => o.blockIds));
	const result: Refinement[] = [];
	for (let i = 0; i < blocks.length; i++) {
		const b = blocks[i]!;
		if (!deferred.has(b.id)) continue;
		const emit = (status: Refinement['status'], reasons: string[]) => result.push({blockId:b.id,status,reasons});
		const s = byId.get(b.id);
		const box = b.boundingBox;
		const next = blocks[i+1], prev = blocks[i-1];
		if (!s || s.selected !== 'heading' || !box || b.column === undefined || bodySize <= 0 || contested.has(b.id) ||
			!next?.boundingBox || next.column !== b.column || next.type !== 'paragraph' || next.isReference || next.tableId) {
			emit('insufficient',['no-safe-local-context']); continue;
		}
		const after = next.boundingBox.y - (box.y+box.height);
		const before = prev?.boundingBox && prev.column === b.column ? box.y-(prev.boundingBox.y+prev.boundingBox.height) : undefined;
		if (!Number.isFinite(after) || (before !== undefined && !Number.isFinite(before))) {
			emit('insufficient',['invalid-gap']); continue;
		}
		if (after < 0 || (before !== undefined && before < 0)) {
			emit('contradicted',['overlapping-neighbor']); continue;
		}
		if (before !== undefined && before >= bodySize * .8 && after <= bodySize * 1.5 &&
			b.sourceText.length <= 120 && (b.lineRectsPdf?.length ?? 0) > 0 && (b.lineRectsPdf?.length ?? 0) <= 2) {
			emit('supported',['section-spacing-pattern']); continue;
		}
		emit('insufficient',['spacing-not-distinctive']);
	}
	return result;
}
