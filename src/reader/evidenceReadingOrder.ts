import type { RawRegion } from './evidenceRegions';
type Rect=RawRegion['bounds'];
export interface RawReadingOrder {
 readonly order:readonly number[];
 readonly status:'single-column-candidate'|'column-candidate'|'ambiguous';
 readonly reasons:readonly string[];
}
/** Page-local horizontal LTR order. Known gutters are explicit input, not
 * inferred truth. Spanning regions divide vertical bands. Overlapping
 * spanning regions abstain. Deterministic diagnostic order, no output rewrite. */
export function orderRawRegions(regions:readonly RawRegion[],gutters:readonly number[]=[]):RawReadingOrder {
 const cuts=[...new Set(gutters.filter(Number.isFinite))].sort((a,b)=>a-b);
 const ids=regions.map((_,i)=>i);
 const bounds=(i:number):Rect=>regions[i]!.bounds;
 const topDown=(i:number,j:number)=>bounds(j)[3]-bounds(i)[3]||bounds(i)[0]-bounds(j)[0]||i-j;
 const fallback=(reason:string):RawReadingOrder=>({order:[...ids].sort(topDown),status:'ambiguous',reasons:[reason]});
 if(regions.some(r=>!r.bounds.every(Number.isFinite)||r.bounds[2]<=r.bounds[0]||r.bounds[3]<=r.bounds[1]))return fallback('invalid-region');
 if(!cuts.length){
  // Horizontally disjoint, vertically overlapping regions may be columns,
  // tables or figures. Never claim single-column certainty in this case.
  for(let i=0;i<regions.length;i++)for(let j=i+1;j<regions.length;j++){
   const a=bounds(i),b=bounds(j);
   if((a[2]<=b[0]||b[2]<=a[0])&&Math.min(a[3],b[3])>Math.max(a[1],b[1]))return fallback('possible-columns-without-gutters');
  }
  return {order:[...ids].sort(topDown),status:'single-column-candidate',reasons:['no-parallel-regions']};
 }
 const spanning=ids.filter(i=>cuts.some(x=>bounds(i)[0]<x&&x<bounds(i)[2])).sort(topDown);
 const remaining=ids.filter(i=>!spanning.includes(i));
 for(let k=0;k<spanning.length;k++){
  const a=bounds(spanning[k]!);
  if(spanning.slice(k+1).some(i=>bounds(i)[3]>a[1])||remaining.some(i=>Math.min(bounds(i)[3],a[3])>Math.max(bounds(i)[1],a[1])))return fallback('spanning-region-overlap');
 }
 const column=(i:number)=>cuts.filter(x=>x<=bounds(i)[0]).length;
 const band=(i:number)=>spanning.filter(j=>bounds(j)[1]>=bounds(i)[3]).length;
 const order:number[]=[];
 for(let k=0;k<=spanning.length;k++){
  order.push(...remaining.filter(i=>band(i)===k).sort((a,b)=>column(a)-column(b)||topDown(a,b)));
  if(k<spanning.length)order.push(spanning[k]!);
 }
 return {order,status:'column-candidate',reasons:['explicit-gutters','spanning-region-bands']};
}
