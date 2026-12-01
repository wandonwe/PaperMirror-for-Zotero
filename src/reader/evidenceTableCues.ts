import type { RawLine } from './evidenceLines';
import type { RawRegion } from './evidenceRegions';
export interface TableCue {readonly regionIndex:number;readonly numericRows:number;readonly totalRows:number}
/** A conservative veto on prose proposals, not a table reconstruction.
 * Repeated short numeric neighbors on the same rows provide evidence
 * unavailable from the label column alone. No legacy ownership used. */
export function detectTableCues(regions:readonly RawRegion[],lines:readonly RawLine[],texts:readonly string[]):TableCue[]{
 const text=lines.map(l=>l.atomIndices.map(i=>texts[i]??'').join(' ').trim());
 const numeric=(s:string)=>s.length<=42&&/\d/.test(s)&&/^[\d\s.,%()+\-−–—±<>≤≥*/:†‡]+$/u.test(s);
 const numericLines=lines.map((l,i)=>({l,i})).filter(x=>numeric(text[x.i]!));
 const result:TableCue[]=[];
 for(let regionIndex=0;regionIndex<regions.length;regionIndex++){
  const r=regions[regionIndex]!;
  if(r.lineIndices.length<4)continue;
  const own=new Set(r.lineIndices);
  let numericRows=0;
  for(const i of r.lineIndices){
   const a=lines[i]!.bounds;
   const s=text[i]!;
   if(s.length>75)continue;
   const height=a[3]-a[1],cy=(a[1]+a[3])/2;
   if(numericLines.some(({l,i:j})=>!own.has(j)&&l.bounds[0]>=a[2]+height*.5&&Math.abs((l.bounds[1]+l.bounds[3])/2-cy)<=height*.5))numericRows++;
  }
  if(numericRows>=3&&numericRows>=r.lineIndices.length*.4)result.push({regionIndex,numericRows,totalRows:r.lineIndices.length});
 }
 return result;
}
