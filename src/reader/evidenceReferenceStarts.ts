import type {RawLine} from './evidenceLines';
export interface ReferenceStart {
 readonly lineIndex:number;
 readonly number:number;
 readonly supportingLineIndices:readonly number[];
}
/** Independent numbered reference-start proposals. Require author-shaped
 * text plus sequential numbering in a vertically aligned local lane.
 * No legacy roles or body gutters. Does not claim continuation ownership. */
export function detectReferenceStarts(lines:readonly RawLine[],texts:readonly string[]):ReferenceStart[]{
 const candidates=lines.flatMap((l,lineIndex)=>{
  const text=l.atomIndices.map(i=>texts[i]??'').join(' ').replace(/\s+/g,' ').trim();
  const m=/^(?:\[(\d{1,4})\]|(\d{1,4})[.)])\s+\p{Lu}[\p{L}'’\-]+\s+(?:\p{Lu}\.?){1,4}(?=[,.;\s]|$)/u.exec(text);
  return m?[{lineIndex,number:Number(m[1]??m[2]),bounds:l.bounds}]:[];
 });
 return candidates.flatMap(a=>{
  const h=a.bounds[3]-a.bounds[1];
  const supportingLineIndices=candidates.filter(b=>{
   const delta=b.number-a.number,dy=a.bounds[3]-b.bounds[3];
   return Math.abs(delta)===1&&delta*dy>0&&Math.abs(dy)<=Math.max(100,12*h)&&Math.abs(a.bounds[0]-b.bounds[0])<=Math.max(3,.6*h);
  }).map(b=>b.lineIndex);
  return supportingLineIndices.length?[{lineIndex:a.lineIndex,number:a.number,supportingLineIndices}]:[];
 });
}
