import type { GeometryAudit } from './evidenceGeometry';
import type { RawLine } from './evidenceLines';
import type { RawRegion } from './evidenceRegions';

export interface RegionAlignment {
 readonly regionIndex:number;
 readonly atomCount:number;
 readonly unowned:number;
 readonly contested:number;
 readonly owners:readonly {blockId:string;atoms:number}[];
 readonly status:'unmapped'|'partial'|'contested'|'single-owner'|'multiple-owners';
}
/** Compare independent region membership to existing ink ownership.
 * A disagreement is an audit lead, never proof that either partition is correct. */
export function alignRawRegions(regions:readonly RawRegion[],lines:readonly RawLine[],geometry:GeometryAudit):RegionAlignment[]{
 const ownership=new Map(geometry.ownership.map(o=>[o.index,o.blockIds]));
 return regions.map((r,regionIndex)=>{
  const ids=r.lineIndices.flatMap(i=>lines[i]?.atomIndices??[]);
  let unowned=0,contested=0;
  const counts=new Map<string,number>();
  for(const i of ids){
   const owners=ownership.get(i)??[];
   if(!owners.length){unowned++;continue;}
   if(owners.length>1){contested++;continue;}
   const id=owners[0]!;
   counts.set(id,(counts.get(id)??0)+1);
  }
  const owners=[...counts].sort((a,b)=>a[0].localeCompare(b[0])).map(([blockId,atoms])=>({blockId,atoms}));
  const status:RegionAlignment['status']=contested?'contested':unowned===ids.length?'unmapped':unowned?'partial':owners.length===1?'single-owner':'multiple-owners';
  return {regionIndex,atomCount:ids.length,unowned,contested,owners,status};
 });
}
