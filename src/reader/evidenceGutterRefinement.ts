import type {GeometryAtom} from './evidenceGeometry';
import type {RawLineResult} from './evidenceLines';
import {detectRawLines} from './evidenceLines';
import {detectRawRegions} from './evidenceRegions';
import {classifyRawRegions} from './evidenceRegionSubjects';
import {orderRawRegions} from './evidenceReadingOrder';
import {inspectSpanningConflicts} from './evidenceSpanningConflicts';
/** Second-pass diagnostic segmentation using inferred gutters.
 * Never split a source atom. Preserve the first pass and explicit abstentions.
 * A lower conflict count is not proof of improved accuracy. */
export function refineWithGutters(atoms:readonly GeometryAtom[],initial:RawLineResult,texts:readonly string[],gutters:readonly number[]){
 const cuts=[...new Set(gutters.filter(Number.isFinite))];
 const refined=cuts.length?detectRawLines(atoms,cuts):initial;
 const regions=detectRawRegions(refined.lines,cuts);
 const subjects=classifyRawRegions(regions,refined.lines,atoms,texts);
 const reading=orderRawRegions(regions,cuts);
 const conflicts=inspectSpanningConflicts(regions,refined.lines,subjects,cuts);
 const crossingAtoms=atoms.filter(a=>a.rect.every(Number.isFinite)&&a.characters>0&&cuts.some(x=>a.rect[0]<x&&x<a.rect[2])).map(a=>a.index);
 const countCrossing=(result:RawLineResult)=>result.lines.filter(l=>cuts.some(x=>l.bounds[0]<x&&x<l.bounds[2])).length;
 return {refined,regions,subjects,reading,conflicts,crossingAtoms,beforeCrossingLines:countCrossing(initial),afterCrossingLines:countCrossing(refined)};
}
