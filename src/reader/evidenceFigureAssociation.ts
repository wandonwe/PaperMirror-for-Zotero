import type { RawRegion } from './evidenceRegions';
import type { RawLine } from './evidenceLines';
import type { RegionSubject } from './evidenceRegionSubjects';
type Rect=RawRegion['bounds'];
export interface FigureAssociation {
 readonly regionIndex:number;
 readonly status:'linked'|'ambiguous'|'no-obstacle-evidence'|'no-nearby-obstacle';
 readonly obstacleIndex?:number;
}
const valid=(r:Rect)=>r.every(Number.isFinite)&&r[2]>r[0]&&r[3]>r[1];
/** Diagnostic figure-caption association on independent regions.
 * Rectangles supplied by the caller are obstacles, not verified figures.
 * Never attach table captions or force a link in a spatial tie. */
export function associateRawFigures(regions:readonly RawRegion[],lines:readonly RawLine[],subjects:readonly RegionSubject[],texts:readonly string[],obstacles:readonly Rect[]):FigureAssociation[]{
 const images=obstacles.map((bounds,index)=>({bounds,index})).filter(x=>valid(x.bounds));
 const result:FigureAssociation[]=[];
 for(const s of subjects){
  if(s.role!=='caption-label')continue;
  const r=regions[s.regionIndex];if(!r||!valid(r.bounds))continue;
  const text=r.lineIndices.flatMap(i=>lines[i]?.atomIndices??[]).map(i=>texts[i]??'').join(' ').trim();
  if(!/^(?:fig(?:ure)?\.?)\s+[sS]?\d+[a-z]?\s*[.:]/i.test(text))continue;
  const emit=(status:FigureAssociation['status'],obstacleIndex?:number)=>result.push({regionIndex:s.regionIndex,status,...(obstacleIndex===undefined?{}:{obstacleIndex})});
  if(!images.length){emit('no-obstacle-evidence');continue;}
  const a=r.bounds;
  const candidates=images.flatMap(({bounds:b,index})=>{
   const horizontal=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))/Math.min(a[2]-a[0],b[2]-b[0]);
   const overlap=Math.min(a[3],b[3])-Math.max(a[1],b[1]);
   const gap=Math.max(0,a[1]-b[3],b[1]-a[3]);
   return horizontal>=.5&&overlap<=0&&gap<=48?[{index,gap}]:[];
  }).sort((a,b)=>a.gap-b.gap||a.index-b.index);
  const first=candidates[0],second=candidates[1];
  if(!first){emit('no-nearby-obstacle');continue;}
  if(second&&second.gap-first.gap<8){emit('ambiguous');continue;}
  emit('linked',first.index);
 }
 // Multiple captions claiming one obstacle require further evidence.
 const counts=new Map<number,number>();
 for(const r of result)if(r.obstacleIndex!==undefined)counts.set(r.obstacleIndex,(counts.get(r.obstacleIndex)??0)+1);
 return result.map(r=>r.obstacleIndex!==undefined&&(counts.get(r.obstacleIndex)??0)>1?{regionIndex:r.regionIndex,status:'ambiguous'}:r);
}
