import type { RawLine } from './evidenceLines';
type Rect = RawLine['bounds'];
export interface RawRegion {
	readonly lineIndices: readonly number[];
	readonly bounds: Rect;
}
const h=(r:Rect)=>r[3]-r[1];
const w=(r:Rect)=>r[2]-r[0];
const union=(a:Rect,b:Rect):Rect=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
/** Conservative region proposals, independent of legacy blocks.
 * Connect only unique mutual vertical neighbors. Branching (e.g. spanning
 * heading above columns) abstains. This is not paragraph ground truth. */
export function detectRawRegions(lines:readonly RawLine[], gutters:readonly number[]=[]):RawRegion[] {
	const order=lines.map((_,i)=>i).sort((a,b)=>lines[b]!.bounds[3]-lines[a]!.bounds[3]||lines[a]!.bounds[0]-lines[b]!.bounds[0]||a-b);
	const next=new Map<number,number[]>(),prev=new Map<number,number[]>();
	for (let p=0;p<order.length;p++) {
		const i=order[p]!,a=lines[i]!.bounds;
		for(let q=p+1;q<order.length;q++){
			const j=order[q]!,b=lines[j]!.bounds;
			const gap=a[1]-b[3],scale=Math.min(h(a),h(b));
			if(gap>1.25*h(a)) break;
			if(scale<=0||gap<-.1*scale||gap>1.25*scale||Math.max(h(a),h(b))>1.35*scale)continue;
			const overlap=Math.min(a[2],b[2])-Math.max(a[0],b[0]);
			if(overlap<.7*Math.min(w(a),w(b))||Math.abs(a[0]-b[0])>1.5*scale)continue;
			if(gutters.some(x=>Number.isFinite(x)&&Math.min(a[0],b[0])<x&&Math.max(a[2],b[2])>x))continue;
			// Require broadly compatible widths to avoid attaching a short heading.
			if(Math.min(w(a),w(b))<.55*Math.max(w(a),w(b)))continue;
			next.set(i,[...(next.get(i)??[]),j]);prev.set(j,[...(prev.get(j)??[]),i]);
		}
	}
	const successor=new Map<number,number>(),incoming=new Set<number>();
	for(const [i,js] of next){if(js.length===1&&prev.get(js[0]!)?.length===1){successor.set(i,js[0]!);incoming.add(js[0]!);}}
	const visited=new Set<number>(),regions:RawRegion[]=[];
	for(const start of [...order.filter(i=>!incoming.has(i)),...order]){
		if(visited.has(start))continue;
		const ids:number[]=[];let bounds=lines[start]!.bounds;let i:number|undefined=start;
		while(i!==undefined&&!visited.has(i)){visited.add(i);ids.push(i);bounds=union(bounds,lines[i]!.bounds);i=successor.get(i);}
		regions.push({lineIndices:ids,bounds});
	}
	return regions;
}
