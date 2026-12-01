import type {RawLine} from './evidenceLines';
import type {ReferenceStart} from './evidenceReferenceStarts';
export interface ReferenceEntryCandidate {
 readonly number:number;
 readonly startLineIndex:number;
 readonly lineIndices:readonly number[];
 readonly nextStartLineIndex:number;
}
/** Only bounded consecutive entries in a supported lane. Last entries
 * abstain from continuation ownership. No text rewriting or output changes. */
export function groupReferenceEntries(lines:readonly RawLine[],starts:readonly ReferenceStart[],texts:readonly string[]):ReferenceEntryCandidate[]{
 const proposals:ReferenceEntryCandidate[]=[];
 const startIds=new Set(starts.map(s=>s.lineIndex));
 for(const a of starts){
  const l=lines[a.lineIndex];if(!l)continue;
  const h=l.bounds[3]-l.bounds[1];if(!(h>0))continue;
  const next=starts.filter(b=>b.number===a.number+1&&a.supportingLineIndices.includes(b.lineIndex)&&lines[b.lineIndex]&&lines[b.lineIndex]!.bounds[3]<l.bounds[3]);
  if(next.length!==1)continue;
  const b=next[0]!,end=lines[b.lineIndex]!;
  const left=Math.min(l.bounds[0],end.bounds[0]),right=Math.max(l.bounds[2],end.bounds[2]);
  const candidates=lines.map((r,i)=>({r,i})).filter(({r,i})=>i!==a.lineIndex&&r.bounds[3]<l.bounds[3]-.4*h&&r.bounds[3]>end.bounds[3]+.4*h&&r.bounds[0]>=left-.5*h&&r.bounds[0]<=left+3*h&&r.bounds[2]<=right+2*h).sort((x,y)=>y.r.bounds[3]-x.r.bounds[3]||x.r.bounds[0]-y.r.bounds[0]);
  let prev=l,valid=true;
  for(const {r,i} of candidates){
   const s=r.atomIndices.map(j=>texts[j]??'').join(' ').trim(),dy=prev.bounds[3]-r.bounds[3],rh=r.bounds[3]-r.bounds[1];
   if(startIds.has(i)||/^(?:\[\d+\]|\d+[.)])\s+\p{Lu}/u.test(s)||dy<.5*h||dy>2.5*h||rh<.65*h||rh>1.5*h){valid=false;break;}
   prev=r;
  }
  if(!valid||prev.bounds[3]-end.bounds[3]>3*h)continue;
  proposals.push({number:a.number,startLineIndex:a.lineIndex,lineIndices:[a.lineIndex,...candidates.map(c=>c.i)],nextStartLineIndex:b.lineIndex});
 }
 const counts=new Map<number,number>();
 for(const p of proposals)for(const i of p.lineIndices)counts.set(i,(counts.get(i)??0)+1);
 return proposals.filter(p=>p.lineIndices.every(i=>counts.get(i)===1));
}
