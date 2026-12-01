import type {RawRegion} from './evidenceRegions';
import type {RegionSubject} from './evidenceRegionSubjects';
export interface SpanningConflict {
 readonly spanningRegion:number;
 readonly otherRegion:number;
 readonly spanningRole:RegionSubject['role'];
 readonly otherRole:RegionSubject['role'];
 readonly gutter:number;
 readonly verticalOverlap:number;
 readonly horizontalOverlap:number;
 readonly kind:'bounding-box-only'|'ink-overlap'|'crossing-line';
}
import type {RawLine} from './evidenceLines';
/** Distinguish envelope overlap from actual line ink overlap.
 * Diagnostic only: absence of ink overlap does not establish reading order.
 * Each conflicting region pair is recorded once per crossed gutter. */
export function inspectSpanningConflicts(regions:readonly RawRegion[],lines:readonly RawLine[],subjects:readonly RegionSubject[],gutters:readonly number[]):SpanningConflict[]{
 const roles=new Map(subjects.map(s=>[s.regionIndex,s.role]));
 const result:SpanningConflict[]=[];
 const cuts=[...new Set(gutters.filter(Number.isFinite))];
 for(const gutter of cuts){
  for(let i=0;i<regions.length;i++){
   const a=regions[i]!,r=a.bounds;
   if(!(r[0]<gutter&&gutter<r[2]))continue;
   for(let j=0;j<regions.length;j++){
    if(i===j)continue;
    const b=regions[j]!,s=b.bounds;
    if(s[0]<gutter&&gutter<s[2]&&j<i)continue;
    const verticalOverlap=Math.min(r[3],s[3])-Math.max(r[1],s[1]);
    if(verticalOverlap<=0)continue;
    const horizontalOverlap=Math.max(0,Math.min(r[2],s[2])-Math.max(r[0],s[0]));
    const al=a.lineIndices.map(k=>lines[k]?.bounds).filter((x):x is RawLine['bounds']=>!!x);
    const bl=b.lineIndices.map(k=>lines[k]?.bounds).filter((x):x is RawLine['bounds']=>!!x);
    const ink=al.some(x=>bl.some(y=>Math.min(x[2],y[2])>Math.max(x[0],y[0])&&Math.min(x[3],y[3])>Math.max(x[1],y[1])));
    const crossing=al.some(x=>x[0]<gutter&&gutter<x[2]&&Math.min(x[3],s[3])>Math.max(x[1],s[1]));
    result.push({spanningRegion:i,otherRegion:j,spanningRole:roles.get(i)??'unknown',otherRole:roles.get(j)??'unknown',gutter,verticalOverlap,horizontalOverlap,kind:ink?'ink-overlap':crossing?'crossing-line':'bounding-box-only'});
   }
  }
 }
 return result;
}
