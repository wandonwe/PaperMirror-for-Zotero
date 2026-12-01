import type { SpanPage } from './pagePipeline';
import type { SourceBlock } from '../types/models';

type Rect = readonly [number, number, number, number];
export interface GeometryAtom {
	readonly index: number;
	readonly rect: Rect;
	readonly characters: number;
	readonly signals: readonly string[];
}
export interface GeometryAudit {
	readonly atoms: readonly GeometryAtom[];
	readonly unowned: readonly number[];
	readonly ownership: readonly { index: number; blockIds: readonly string[] }[];
	readonly multiplyOwned: readonly number[];
	readonly relations: readonly { from: string; to: string; kind: 'precedes' | 'shares-region' }[];
}
const valid = (r: Rect): boolean => r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1];
function fraction(a: Rect, b: Rect): number {
	if (!valid(a) || !valid(b)) return 0;
	return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
		* Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])) / ((a[2] - a[0]) * (a[3] - a[1]));
}

/** Independent raw-span signals, before any legacy block classifications. */
export function collectGeometry(page: SpanPage, bodySize: number, obstacles: readonly Rect[] = []): GeometryAtom[] {
	const [ox, oy] = page.origin ?? [0, 0];
	return page.items.map((span, index) => {
		const rect = Object.freeze([...span.rect] as [number, number, number, number]);
		const signals: string[] = [];
		if (!valid(rect)) signals.push('invalid-geometry');
		else {
			if (rect[1] - oy < page.pageHeight * .06 || rect[3] - oy > page.pageHeight * .94) signals.push('page-margin');
			if (obstacles.some(r => fraction(rect, r) >= .8)) signals.push('inside-image-obstacle');
			if (bodySize > 0 && span.fontSize && span.fontSize >= bodySize * 1.3) signals.push('large-font');
			if (span.bold) signals.push('bold');
			if (bodySize > 0 && span.fontSize && Math.abs(span.fontSize / bodySize - 1) <= .12) signals.push('body-font');
			if (rect[0] < ox || rect[2] > ox + page.pageWidth) signals.push('outside-horizontal-page');
		}
		return Object.freeze({ index, rect, characters: span.text.length, signals: Object.freeze(signals) });
	});
}

/** Geometry coverage is a diagnostic, not text recall. Only source line ink is
 * used; large region bounding boxes would falsely claim unrelated text. */
export function auditGeometry(atoms: readonly GeometryAtom[], blocks: readonly SourceBlock[]): GeometryAudit {
	const unowned: number[] = [], multiplyOwned: number[] = [];
	const ownership: GeometryAudit['ownership'][number][] = [];
	const ink = blocks.map(b => ({ id: b.id, lines: b.lineRectsPdf ?? [] }));
	for (const a of atoms) {
		if (!valid(a.rect) || !a.characters) continue;
		const owners = new Set(ink.filter(b => b.lines.some(r => fraction(a.rect, r) >= .8)).map(b => b.id));
		ownership.push({ index: a.index, blockIds: [...owners] });
		if (owners.size === 0) unowned.push(a.index);
		if (owners.size > 1) multiplyOwned.push(a.index);
	}
	const relations: GeometryAudit['relations'][number][] = [];
	const regionFirst = new Map<string, string>();
	for (let i = 0; i < blocks.length; i++) {
		const b = blocks[i]!;
		if (i > 0) relations.push({ from: blocks[i - 1]!.id, to: b.id, kind: 'precedes' });
		const region = b.sourceRegion?.id;
		if (region) {
			const first = regionFirst.get(region);
			if (first && first !== b.id) relations.push({ from: first, to: b.id, kind: 'shares-region' });
			else regionFirst.set(region, b.id);
		}
	}
	return { atoms, unowned, multiplyOwned, relations, ownership };
}
