import type { SourceBlock } from '../types/models';
import type { Resolution } from './evidenceResolver';

type Rect = readonly [number, number, number, number];
export interface SceneNode {
	readonly id: string;
	readonly kind: 'block' | 'image-obstacle' | 'table';
	readonly bounds?: Rect;
}
export interface SceneEdge {
	readonly from: string;
	readonly to: string;
	readonly kind: 'section-member' | 'table-member' | 'caption-candidate';
	readonly evidence: string;
}
export interface PageScene {
	readonly nodes: readonly SceneNode[];
	readonly edges: readonly SceneEdge[];
	readonly ambiguousCaptions: readonly string[];
}
function valid(r: Rect): boolean {
	return r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1];
}
function inkBounds(b: SourceBlock): Rect | undefined {
	const lines = (b.lineRectsPdf ?? []).filter(valid);
	if (!lines.length) return undefined;
	return lines.reduce<Rect>((a,r) => [Math.min(a[0],r[0]),Math.min(a[1],r[1]),Math.max(a[2],r[2]),Math.max(a[3],r[3])],lines[0]!);
}
const blockId = (id: string) => 'block:' + id;
/** A page-local graph. Image rectangles are obstacles, not verified figures.
 * Caption links are hypotheses; ties abstain. No text or source block is modified. */
export function buildPageScene(blocks: readonly SourceBlock[], obstacles: readonly Rect[], resolutions: readonly Resolution[]): PageScene {
	const nodes: SceneNode[] = [], edges: SceneEdge[] = [], ambiguousCaptions: string[] = [];
	const roles = new Map(resolutions.map(r => [r.blockId,r.resolved]));
	const images = obstacles.flatMap((r,i) => valid(r) ? [{id:'image:' + i, kind:'image-obstacle' as const, bounds:r}] : []);
	nodes.push(...images);
	const tables = new Set<string>();
	const headings = new Map<number,string>();
	for (const b of blocks) {
		const id = blockId(b.id), bounds = inkBounds(b);
		nodes.push({id,kind:'block',...(bounds ? {bounds} : {})});
		const role = roles.get(b.id) ?? b.type;
		if (b.tableId) {
			const table = 'table:' + b.tableId;
			if (!tables.has(table)) { tables.add(table); nodes.push({id:table,kind:'table'}); }
			edges.push({from:table,to:id,kind:'table-member',evidence:'explicit-table-id'});
		}
		if (b.isReference || b.tableId || b.translationMode === 'preserve') continue;
		const col = b.column;
		if ((role === 'heading' || role === 'title') && col !== undefined) {
			if (col === -1) headings.clear();
			headings.set(col,id);
		} else if ((role === 'paragraph' || role === 'list') && col !== undefined) {
			const heading = headings.get(col) ?? headings.get(-1);
			if (heading) edges.push({from:heading,to:id,kind:'section-member',evidence:'preceding-heading-in-column'});
		}
		if (b.type !== 'caption' || !bounds || !/^(?:fig(?:ure)?\.?)\s*\d/i.test(b.sourceText.trim())) continue;
		const candidates = images.flatMap(img => {
			const r = img.bounds;
			const overlap = Math.max(0, Math.min(r[2],bounds[2])-Math.max(r[0],bounds[0])) / Math.min(r[2]-r[0],bounds[2]-bounds[0]);
			const gap = Math.max(0,r[1]-bounds[3],bounds[1]-r[3]);
			const verticalOverlap = Math.min(r[3],bounds[3])-Math.max(r[1],bounds[1]);
			return overlap >= .5 && gap <= 48 && verticalOverlap <= 0 ? [{id:img.id,gap}] : [];
		}).sort((a,b) => a.gap-b.gap);
		const first = candidates[0], second = candidates[1];
		if (!first || (second && second.gap-first.gap < 8)) { ambiguousCaptions.push(id); continue; }
		edges.push({from:id,to:first.id,kind:'caption-candidate',evidence:'figure-prefix-horizontal-overlap-vertical-gap'});
	}
	return {nodes,edges,ambiguousCaptions};
}
