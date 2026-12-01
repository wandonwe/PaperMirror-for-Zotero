import type { GeometryAtom } from './evidenceGeometry';

type Rect = readonly [number, number, number, number];
export interface RawLine {
	readonly atomIndices: readonly number[];
	readonly bounds: Rect;
}
export interface RawLineResult {
	readonly lines: readonly RawLine[];
	readonly excluded: readonly number[];
}
const valid = (r: Rect) => r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1];
const center = (r: Rect) => (r[1] + r[3]) / 2;
const height = (r: Rect) => r[3] - r[1];
const union = (a: Rect, b: Rect): Rect => [Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.max(a[2],b[2]), Math.max(a[3],b[3])];
/** Independent horizontal line-fragment proposals in PDF user space.
 * A fixed row anchor prevents vertical transitive merging. Split wide gaps
 * and explicit gutter crossings; never split the contents of a raw atom.
 * No legacy blocks, semantic labels, or reading-order claims. */
export function detectRawLines(atoms: readonly GeometryAtom[], gutters: readonly number[] = []): RawLineResult {
	const excluded: number[] = [];
	const eligible = atoms.filter(a => {
		if (!valid(a.rect) || !a.characters) { excluded.push(a.index); return false; }
		return true;
	}).sort((a,b) => center(b.rect)-center(a.rect) || a.rect[0]-b.rect[0] || a.index-b.index);
	const rows: { anchor: Rect; atoms: GeometryAtom[] }[] = [];
	for (const a of eligible) {
		const row = rows.find(r => Math.abs(center(r.anchor)-center(a.rect)) <= .35*Math.min(height(r.anchor),height(a.rect)));
		if (row) row.atoms.push(a);
		else rows.push({anchor:a.rect,atoms:[a]});
	}
	const lines: RawLine[] = [];
	for (const row of rows) {
		row.atoms.sort((a,b) => a.rect[0]-b.rect[0] || a.index-b.index);
		let group: GeometryAtom[] = [], bounds: Rect | undefined;
		const flush = () => {
			if (bounds) lines.push({atomIndices:group.map(a=>a.index),bounds});
			group=[]; bounds=undefined;
		};
		for (const a of row.atoms) {
			const prev=group[group.length-1];
			if (bounds && prev) {
				const gap=a.rect[0]-bounds[2];
				const limit=1.5*Math.min(height(prev.rect),height(a.rect));
				const gutter= gutters.some(x=>Number.isFinite(x) && bounds![2]<=x && x<=a.rect[0]);
				if (gap>limit || gutter) flush();
			}
			group.push(a);
			bounds=bounds ? union(bounds,a.rect) : a.rect;
		}
		flush();
	}
	return {lines,excluded};
}
