import type {RawLine} from './evidenceLines';
import type {GutterProposal} from './evidenceGutters';
export interface GutterSupportAudit {
 readonly x:number;
 readonly crossingLineCount:number;
 readonly crossingReferenceLikeCount:number;
 readonly crossingNumericCount:number;
 readonly crossingCaptionCount:number;
 readonly crossingOtherCount:number;
}
/** Diagnostic veto evidence for page-global gutter assumptions.
 * Bibliography-like text, numeric table entries and captions crossing a
 * proposed gutter suggest local layout changes; do not infer their roles
 * solely from these cues. No parser or ordering decisions are changed. */
export function auditGutterSupport(gutters:readonly GutterProposal[],lines:readonly RawLine[],texts:readonly string[]):GutterSupportAudit[]{
 return gutters.map(g=>{
  let crossingLineCount=0,crossingReferenceLikeCount=0,crossingNumericCount=0,crossingCaptionCount=0,crossingOtherCount=0;
  for(const l of lines){
   if(!(l.bounds[0]<g.x&&g.x<l.bounds[2]))continue;
   crossingLineCount++;
   const s=l.atomIndices.map(i=>texts[i]??'').join(' ').trim();
   if(/^(?:fig(?:ure)?\.?|table)\s+[sS]?\d+/i.test(s))crossingCaptionCount++;
   else if(/\d/.test(s)&&/^[\d\s.,%()+\-−–—±<>≤≥*/:†‡]+$/u.test(s))crossingNumericCount++;
   else if(/\bet al\.|\b(?:19|20)\d{2}\s*;\s*\d+\s*:/i.test(s))crossingReferenceLikeCount++;
   else crossingOtherCount++;
  }
  return {x:g.x,crossingLineCount,crossingReferenceLikeCount,crossingNumericCount,crossingCaptionCount,crossingOtherCount};
 });
}
