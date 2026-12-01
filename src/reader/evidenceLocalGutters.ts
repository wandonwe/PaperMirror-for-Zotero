import type {RawRegion} from './evidenceRegions';
import type {RawLine} from './evidenceLines';
import type {RegionSubject} from './evidenceRegionSubjects';
import type {GutterProposal} from './evidenceGutters';
export interface LocalGutter {
 readonly x:number;
 readonly low:number;
 readonly high:number;
 readonly supportPairs:readonly (readonly [number,number])[];
}
/** Local positive support only. Never bridge unsupported gaps. A crossing
 * line vetoes its own vertical interval, not the entire page. The output
 * is evidence, not a partition or a verified reading order. */
export function localizeGutters(gutters:readonly GutterProposal[],regions:readonly RawRegion[],lines:readonly RawLine[],subjects:readonly RegionSubject[],pageWidth:number):LocalGutter[]{
 if(!Number.isFinite(pageWidth)||pageWidth<=0)return [];
 const prose=[...new Set(subjects.filter(s=>s.role==='body-candidate').map(s=>s.regionIndex))].filter(i=>{
  const r=regions[i]?.bounds;return !!r&&r.every(Number.isFinite)&&r[2]-r[0]>=pageWidth*.15&&r[3]>r[1];
 });
 const out:LocalGutter[]=[];
 for(const g of gutters){
  if(!Number.isFinite(g.x))continue;
  const support:{low:number;high:number;pair:readonly [number,number]}[]=[];
  for(const i of prose)for(const j of prose){
   const a=regions[i]!.bounds,b=regions[j]!.bounds;
   const gap=b[0]-a[2],low=Math.max(a[1],b[1]),high=Math.min(a[3],b[3]);
   if(a[2]<g.x&&g.x<b[0]&&gap>=pageWidth*.015&&gap<=pageWidth*.15&&high-low>=12)support.push({low,high,pair:[i,j]});
  }
  const blockers=lines.map(l=>l.bounds).filter(r=>r.every(Number.isFinite)&&r[0]<g.x&&g.x<r[2]&&r[3]>r[1]);
  const endpoints=[...new Set([...support.flatMap(s=>[s.low,s.high]),...blockers.flatMap(r=>[r[1],r[3]])])].sort((a,b)=>a-b);
  let current:{low:number;high:number;pairs:Map<string,readonly [number,number]>}|undefined;
  const flush=()=>{if(current&&current.high-current.low>=12)out.push({x:g.x,low:current.low,high:current.high,supportPairs:[...current.pairs.values()]});current=undefined;};
  for(let i=0;i+1<endpoints.length;i++){
   const low=endpoints[i]!,high=endpoints[i+1]!;
   const active=support.filter(s=>s.low<=low&&s.high>=high);
   if(!active.length||blockers.some(r=>r[1]<high&&r[3]>low)){flush();continue;}
   if(!current)current={low,high,pairs:new Map()};
   current.high=high;
   for(const s of active)current.pairs.set(s.pair.join(':'),s.pair);
  }
  flush();
 }
 return out.sort((a,b)=>a.x-b.x||a.low-b.low);
}
