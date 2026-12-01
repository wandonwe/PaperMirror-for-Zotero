import type {RawRegion} from './evidenceRegions';
import type {RegionSubject} from './evidenceRegionSubjects';
export interface GutterProposal {readonly x:number;readonly supportPairs:number;readonly supportHeight:number}
/** Conservative page-local gutter hypotheses from independently classified
 * prose regions. Unknown/table regions cannot provide positive support.
 * Require vertically overlapping, horizontally separated prose on both sides,
 * then intersect their gaps. No claim that absence means single-column. */
export function inferRawGutters(regions:readonly RawRegion[],subjects:readonly RegionSubject[],pageWidth:number):GutterProposal[]{
 if(!Number.isFinite(pageWidth)||pageWidth<=0)return [];
 const prose=subjects.filter(s=>s.role==='body-candidate').map(s=>regions[s.regionIndex]?.bounds).filter((r):r is RawRegion['bounds']=>!!r&&r.every(Number.isFinite)&&r[2]-r[0]>=pageWidth*.15&&r[3]>r[1]);
 const pairs:{left:number;right:number;low:number;high:number}[]=[];
 for(const a of prose)for(const b of prose){
  const gap=b[0]-a[2],low=Math.max(a[1],b[1]),high=Math.min(a[3],b[3]);
  if(gap>=pageWidth*.015&&gap<=pageWidth*.15&&high-low>=12)pairs.push({left:a[2],right:b[0],low,high});
 }
 const candidates:GutterProposal[]=[];
 for(const p of pairs){
  const x=(p.left+p.right)/2;
  const support=pairs.filter(q=>q.left<x&&x<q.right);
  const intervals=support.map(q=>[q.low,q.high] as const).sort((a,b)=>a[0]-b[0]);
  let height=0,end=-Infinity;
  for(const [lo,hi] of intervals){height+=Math.max(0,hi-Math.max(lo,end));end=Math.max(end,hi);}
  if(support.length>=2&&height>=48)candidates.push({x,supportPairs:support.length,supportHeight:height});
 }
 candidates.sort((a,b)=>b.supportHeight-a.supportHeight||b.supportPairs-a.supportPairs||a.x-b.x);
 const result:GutterProposal[]=[];
 for(const c of candidates)if(!result.some(r=>Math.abs(r.x-c.x)<pageWidth*.15))result.push(c);
 return result.sort((a,b)=>a.x-b.x);
}
