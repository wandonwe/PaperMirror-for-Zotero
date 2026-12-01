import type { GeometryAtom } from './evidenceGeometry';
import type { RawLine } from './evidenceLines';
import type { RawRegion } from './evidenceRegions';
import { detectTableCues } from './evidenceTableCues';
export type RegionRole = 'section-heading'|'author-metadata'|'caption-label'|'body-candidate'|'table-candidate'|'unknown';
export interface RegionSubject {
 readonly regionIndex:number;
 readonly role:RegionRole;
 readonly reasons:readonly string[];
}
const section=/^(?:(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|introduction|background|purpose|objective[s]?|materials and methods|patients and methods|methods|results|discussion|conclusion[s]?|limitations|references|acknowledg(?:e)?ments|funding|disclosures|conflicts? of interest))\s*[:.]?$/i;
const caption=/^(?:figure|fig\.?|table)\s+[sS]?\d+[a-z]?\s*[.:]/i;
const credentials=/(?:,\s*|\s+)(?:MD|M\.D\.|PhD|Ph\.D\.|MBBS|FRCR|MPH|MSc|DO)\s*[,.;]?$/i;
/** Diagnostic only. Uses original atom text and independently reconstructed
 * lines/regions, never legacy role or block boundaries. English-first.
 * Absence of a cue is not evidence of body text. */
export function classifyRawRegions(regions:readonly RawRegion[],lines:readonly RawLine[],atoms:readonly GeometryAtom[],texts:readonly string[]):RegionSubject[]{
 const tableRegions=new Set(detectTableCues(regions,lines,texts).map(c=>c.regionIndex));
 const byId=new Map(atoms.map(a=>[a.index,a]));
 return regions.map((region,regionIndex)=>{
  const ids=region.lineIndices.flatMap(i=>lines[i]?.atomIndices??[]);
  const members=ids.map(i=>byId.get(i));
  const lineText=region.lineIndices.map(i=>(lines[i]?.atomIndices??[]).map(j=>texts[j]??'').join(' ').replace(/\s+/g,' ').trim());
  const text=lineText.join(' ').trim();
  const emit=(role:RegionRole,...reasons:string[]):RegionSubject=>({regionIndex,role,reasons});
  if(!ids.length||members.some(a=>!a||a.signals.includes('inside-image-obstacle')||a.signals.includes('invalid-geometry')))return emit('unknown','unreliable-region');
  if(members.some(a=>a!.signals.includes('page-margin')))return emit('unknown','margin-context');
  if(region.lineIndices.length<=2&&text.length<=90&&section.test(text))return emit('section-heading','exact-section-label');
  if(caption.test(text))return emit('caption-label','numbered-caption-prefix');
  if(region.lineIndices.length<=2&&text.length<=120&&credentials.test(text)&&/^[\p{L} .,'’\-]+$/u.test(text))return emit('author-metadata','name-like-credential-suffix');
  if(tableRegions.has(regionIndex))return emit('table-candidate','repeated-numeric-row-neighbors');
  const words=text.split(/\s+/).filter(w=>/\p{L}/u.test(w)).length;
  if(region.lineIndices.length>=3&&text.length>=180&&words>=25&&/[.!?](?:\s|$)/.test(text)&&!lineText.some(s=>section.test(s)||caption.test(s))&&members.every(a=>!a!.signals.includes('large-font')&&!a!.signals.includes('bold')))return emit('body-candidate','multiline-prose-shape');
  return emit('unknown','insufficient-semantic-evidence');
 });
}
