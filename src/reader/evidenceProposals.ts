import type { GeometryAudit } from './evidenceGeometry';

export type RawRole = 'heading' | 'paragraph' | 'furniture' | 'image-text' | 'unknown';
export interface RawProposal {
	readonly index: number;
	readonly role: RawRole;
	readonly evidence: readonly string[];
}
export function proposeRawRoles(geometry: GeometryAudit): RawProposal[] {
	return geometry.atoms.map(a => {
		const has = (s: string) => a.signals.includes(s);
		let role: RawRole = 'unknown';
		if (!has('invalid-geometry')) {
			if (has('inside-image-obstacle')) role = 'image-text';
			else if (has('large-font') && has('bold')) role = 'heading';
			else if (has('page-margin') && !has('large-font')) role = 'furniture';
			else if (has('body-font') && !has('bold') && a.characters >= 80) role = 'paragraph';
			// Short body-sized runs can be headings, labels, names or table text.
			// Font size alone does not distinguish them; abstain rather than vote.
		}
		return { index: a.index, role, evidence: a.signals };
	});
}
export interface RawConsensus {
	readonly blockId: string;
	readonly role: RawRole;
	readonly support: number;
	readonly observed: number;
}
/** Only uniquely owned atoms vote. Character weights are capped so a single
 * long run does not dominate a collection of independent observations. */
export function rawConsensus(geometry: GeometryAudit, proposals: readonly RawProposal[]): RawConsensus[] {
	const byIndex = new Map(proposals.map(p => [p.index, p]));
	const atoms = new Map(geometry.atoms.map(a => [a.index, a]));
	const groups = new Map<string, { observed: number; votes: Map<RawRole, number> }>();
	for (const own of geometry.ownership) {
		if (own.blockIds.length !== 1) continue;
		const id = own.blockIds[0]!;
		const p = byIndex.get(own.index), a = atoms.get(own.index);
		if (!p || !a) continue;
		const n = Math.min(32, a.characters);
		const group = groups.get(id) ?? { observed: 0, votes: new Map<RawRole, number>() };
		group.observed += n;
		group.votes.set(p.role, (group.votes.get(p.role) ?? 0) + n);
		groups.set(id, group);
	}
	return [...groups].map(([blockId, g]) => {
		const top = [...g.votes].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
		const support = top && g.observed ? top[1] / g.observed : 0;
		return { blockId, role: top && support >= .75 ? top[0] : 'unknown', support, observed: g.observed };
	});
}
