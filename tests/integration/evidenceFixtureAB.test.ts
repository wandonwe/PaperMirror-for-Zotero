import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareEvidencePage } from '../../src/reader/evidenceLayout';
import { structureSpanPage, type SpanPage } from '../../src/reader/pagePipeline';
import { validatePageIR } from '../../src/ir/documentIR';

const reviews=JSON.parse(readFileSync(join(process.cwd(),'tests','fixtures','evidence','region-review-v1.json'),'utf8')) as {examples:{fixture:string;atomIndices:number[];expected:string}[]};
const dir = join(process.cwd(), 'tests', 'fixtures', 'layout');
const files = readdirSync(dir).filter(f => f.endsWith('.spans.json')).sort();
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

test('evidence A/B on deduplicated historical PDF span fixtures', () => {
	const seen = new Set<string>();
	const rejectionCounts = new Map<string, number>();
	let disagreements = 0;
	const rows: { fixture: string; blocks: number; candidates: number; accepted: number; applied: number; fallback: boolean; baselineViolations: number; experimentalViolations: number; baselineMs: number; evidenceMs: number; changed: readonly string[] }[] = [];
	for (const file of files) {
		const page = JSON.parse(readFileSync(join(dir, file), 'utf8')) as SpanPage;
		const key = digest(JSON.stringify([page.pageWidth, page.pageHeight, page.origin, page.items]));
		if (seen.has(key)) continue;
		seen.add(key);
		const context = { pageIndex: 0, includeReferences: true, referencesAlreadyStarted: false, bodyFontSize: 10 };
		const input = JSON.stringify(page);
		// Fresh equivalent inputs. Timing is exploratory (fixed execution order).
		let t = performance.now();
		const a = structureSpanPage(JSON.parse(input) as SpanPage, context);
		const baselineMs = performance.now() - t;
		t = performance.now();
		const b = compareEvidencePage(JSON.parse(input) as SpanPage, context);
		const evidenceMs = performance.now() - t;
		assert.deepEqual(b.baseline, a, file + ': shadow baseline differs');
		const output = b.experimental.output;
		const lines = b.report.rawLines;
		const indices = [...lines.lines.flatMap(l=>l.atomIndices),...lines.excluded].sort((x,y)=>x-y);
		assert.deepEqual(indices,page.items.map((_,i)=>i),file+': raw atom partition');
		console.log('EVIDENCE_RAW_LINES '+JSON.stringify({fixture:file,lines:lines.lines.length,excluded:lines.excluded.length,atoms:indices.length}));
		const regions = b.report.rawRegions;
		assert.deepEqual(regions.flatMap(r=>r.lineIndices).sort((a,b)=>a-b),lines.lines.map((_,i)=>i),file+': raw line partition');
		console.log('EVIDENCE_RAW_REGIONS '+JSON.stringify({fixture:file,regions:regions.length,multiLine:regions.filter(r=>r.lineIndices.length>1).length,lines:lines.lines.length}));
		const regionSubjects=b.report.regionSubjects;
		assert.deepEqual(regionSubjects.map(s=>s.regionIndex),regions.map((_,i)=>i),file+': region subject partition');
		for(const review of reviews.examples.filter(x=>x.fixture===file)){
			const anchors=new Set(review.atomIndices);
			const matches=regions.map((r,i)=>({i,hits:r.lineIndices.flatMap(j=>lines.lines[j]!.atomIndices).filter(j=>anchors.has(j)).length})).filter(r=>r.hits>0);
			assert.equal(matches.reduce((n,r)=>n+r.hits,0),anchors.size,file+': reviewed anchors covered');
			const bad=matches.filter(r=>regionSubjects[r.i]?.role==='body-candidate');
			console.log('EVIDENCE_TABLE_REVIEW '+JSON.stringify({fixture:file,anchors:anchors.size,matches:matches.map(r=>({...r,role:regionSubjects[r.i]?.role})),bad:bad.length}));
			assert.equal(bad.length,0,file+': reviewed table labels must not become prose');
		}
		const roles:Record<string,number>={};
		for(const s of regionSubjects)roles[s.role]=(roles[s.role]??0)+1;
		console.log('EVIDENCE_REGION_SUBJECTS '+JSON.stringify({fixture:file,roles}));
		const reading=b.report.rawReadingOrder;
		assert.deepEqual([...reading.order].sort((a,b)=>a-b),regions.map((_,i)=>i),file+': reading order permutation');
		console.log('EVIDENCE_READING_ORDER '+JSON.stringify({fixture:file,status:reading.status,reasons:reading.reasons,regions:reading.order.length}));
		const inferred=b.report.inferredReadingOrder;
		assert.deepEqual([...inferred.order].sort((a,b)=>a-b),regions.map((_,i)=>i),file+': inferred reading order permutation');
		console.log('EVIDENCE_INFERRED_GUTTERS '+JSON.stringify({fixture:file,gutters:b.report.inferredGutters,status:inferred.status,reasons:inferred.reasons}));
		const starts=b.report.referenceStarts;
		assert.equal(new Set(starts.map(r=>r.lineIndex)).size,starts.length,file+': unique reference starts');
		for(const r of starts)assert.ok(r.supportingLineIndices.length&&r.supportingLineIndices.every(i=>i!==r.lineIndex&&i>=0&&i<lines.lines.length),file+': reference start provenance');
		console.log('EVIDENCE_REFERENCE_STARTS '+JSON.stringify({fixture:file,starts:starts.map(r=>({number:r.number,lineIndex:r.lineIndex,atomIndices:lines.lines[r.lineIndex]!.atomIndices}))}));
		if(file==='jacc2020-p15.spans.json'){
			const ids=new Set(starts.flatMap(r=>lines.lines[r.lineIndex]!.atomIndices));
			const anchors=[238,249,258];
			console.log('EVIDENCE_REFERENCE_REVIEW '+JSON.stringify({fixture:file,anchors:anchors.length,found:anchors.filter(i=>ids.has(i)).length}));
			assert.ok(anchors.filter(i=>ids.has(i)).length>=2,file+': at least two reviewed reference starts');
		}
		const entries=b.report.referenceEntries;
		const owned=entries.flatMap(e=>e.lineIndices);
		assert.equal(new Set(owned).size,owned.length,file+': unique reference line ownership');
		for(const e of entries){
			assert.equal(e.lineIndices[0],e.startLineIndex,file+': entry anchor');
			assert.ok(!e.lineIndices.includes(e.nextStartLineIndex),file+': next entry excluded');
		}
		console.log('EVIDENCE_REFERENCE_ENTRIES '+JSON.stringify({fixture:file,entries:entries.map(e=>({number:e.number,atomIndices:e.lineIndices.flatMap(i=>lines.lines[i]!.atomIndices)}))}));
		if(file==='jacc2020-p15.spans.json'){
			for(const [number,lo,hi] of [[8,237,247],[9,248,256]] as const){
				const e=entries.find(e=>e.number===number);
				assert.ok(e,file+': reviewed entry '+number);
				assert.deepEqual(e.lineIndices.flatMap(i=>lines.lines[i]!.atomIndices).sort((a,b)=>a-b),Array.from({length:hi-lo+1},(_,i)=>lo+i),file+': reviewed entry atom ownership');
			}
		}
		const local=b.report.localGutters;
		for(const g of local){
			assert.ok(g.high-g.low>=12&&g.supportPairs.length>0,file+': local support');
			assert.ok(b.report.inferredGutters.some(p=>p.x===g.x),file+': local gutter provenance');
			assert.ok(!lines.lines.some(l=>l.bounds[0]<g.x&&g.x<l.bounds[2]&&l.bounds[1]<g.high&&l.bounds[3]>g.low),file+': local gutter crosses line');
			for(const [i,j] of g.supportPairs)assert.ok(regionSubjects[i]?.role==='body-candidate'&&regionSubjects[j]?.role==='body-candidate',file+': prose provenance');
		}
		console.log('EVIDENCE_LOCAL_GUTTERS '+JSON.stringify({fixture:file,intervals:local,localHeight:local.reduce((n,g)=>n+g.high-g.low,0)}));
		const conflicts=b.report.spanningConflicts;
		for(const c of conflicts){
			assert.ok(c.spanningRegion!==c.otherRegion&&c.verticalOverlap>0,file+': valid spanning conflict');
			assert.ok(b.report.inferredGutters.some(g=>g.x===c.gutter),file+': conflict gutter exists');
		}
		if(inferred.reasons.includes('spanning-region-overlap'))assert.ok(conflicts.length>0,file+': explain spanning overlap');
		console.log('EVIDENCE_SPANNING_CONFLICTS '+JSON.stringify({fixture:file,conflicts}));
		for(const a of b.report.gutterSupportAudit){
			assert.equal(a.crossingLineCount,a.crossingReferenceLikeCount+a.crossingNumericCount+a.crossingCaptionCount+a.crossingOtherCount,file+': gutter cue accounting');
			console.log('EVIDENCE_GUTTER_SUPPORT_AUDIT '+JSON.stringify({fixture:file,...a}));
		}
		const refined=b.report.gutterRefinement;
		if(refined){
			assert.deepEqual([...refined.refined.lines.flatMap(l=>l.atomIndices),...refined.refined.excluded].sort((a,b)=>a-b),indices,file+': refined atom partition');
			assert.deepEqual([...refined.reading.order].sort((a,b)=>a-b),refined.regions.map((_,i)=>i),file+': refined order permutation');
			assert.deepEqual(refined.regions.flatMap(r=>r.lineIndices).sort((a,b)=>a-b),refined.refined.lines.map((_,i)=>i),file+': refined region partition');
			console.log('EVIDENCE_GUTTER_REFINEMENT '+JSON.stringify({fixture:file,before:refined.beforeCrossingLines,after:refined.afterCrossingLines,crossingAtoms:refined.crossingAtoms.length,beforeConflicts:conflicts.length,afterConflicts:refined.conflicts.length,beforeStatus:inferred.status,afterStatus:refined.reading.status}));
		}
		const figures=b.report.figureAssociations;
		assert.equal(new Set(figures.map(f=>f.regionIndex)).size,figures.length,file+': unique figure caption associations');
		assert.ok(figures.every(f=>f.status==='no-obstacle-evidence'),file+': fixture has no obstacle context');
		console.log('EVIDENCE_FIGURE_ASSOCIATIONS '+JSON.stringify({fixture:file,captions:figures.length,linked:figures.filter(f=>f.status==='linked').length,missingEvidence:figures.filter(f=>f.status==='no-obstacle-evidence').length}));
		const alignment=b.report.regionAlignment;
		assert.equal(alignment.length,regions.length,file+': alignment coverage');
		const status:Record<string,number>={};
		const ownerRegions=new Map<string,number>();
		for(const r of alignment){
			assert.equal(r.atomCount,r.unowned+r.contested+r.owners.reduce((n,o)=>n+o.atoms,0),file+': alignment accounting');
			status[r.status]=(status[r.status]??0)+1;
			for(const o of r.owners)ownerRegions.set(o.blockId,(ownerRegions.get(o.blockId)??0)+1);
			if(r.status!=='single-owner')console.log('EVIDENCE_REGION_ALIGNMENT_DETAIL '+JSON.stringify({fixture:file,...r,role:regionSubjects[r.regionIndex]?.role,bounds:regions[r.regionIndex]?.bounds}));
		}
		console.log('EVIDENCE_REGION_ALIGNMENT '+JSON.stringify({fixture:file,status,blocksInMultipleRegions:[...ownerRegions.values()].filter(n=>n>1).length}));
		const byId = new Map(b.report.subjects.map(s => [s.blockId, s]));
		const raw = new Map(b.report.rawConsensus.map(s => [s.blockId, s]));
		const refinement = new Map(b.report.refinements.map(r => [r.blockId, r]));
		for (const r of b.report.resolutions) {
			if (r.baseline === r.proposed) continue;
			disagreements++;
			const key = r.status + ':' + r.reasons.join(',');
			rejectionCounts.set(key, (rejectionCounts.get(key) ?? 0) + 1);
			const block = a.blocks.find(x => x.id === r.blockId)!;
			console.log('EVIDENCE_AB_DISAGREEMENT ' + JSON.stringify({
				fixture:file, blockId:r.blockId, index:block.readingIndex ?? block.order,
				textHash:digest(block.sourceText), characters:block.sourceText.length,
				lineRectsPdf:block.lineRectsPdf, column:block.column, fontSize:block.fontSize,
				region:block.sourceRegion?.kind, resolution:r, subject:byId.get(r.blockId),
				rawConsensus:raw.get(r.blockId), refinement:refinement.get(r.blockId)
			}));
		}
		assert.equal(output.blocks.length, a.blocks.length, file);
		assert.equal(output.referencesStarted, a.referencesStarted, file);
		assert.equal(output.sourceBlockCount, a.sourceBlockCount, file);
		for (let i = 0; i < a.blocks.length; i++) {
			const old = a.blocks[i]!, next = output.blocks[i]!;
			assert.deepEqual({...next, type: old.type}, old, file + ': non-type data changed');
			assert.equal(old.type !== next.type, b.experimental.changedIds.includes(old.id), file);
		}
		const av = validatePageIR({pageIndex:0,blocks:a.blocks});
		const bv = validatePageIR({pageIndex:0,blocks:output.blocks});
		assert.deepEqual(bv,av,file + ': new IR violations');
		rows.push({fixture:file,blocks:a.blocks.length,candidates:b.report.changedCandidates,
			accepted:b.report.resolutions.filter(r=>r.status==='accepted').length,applied:b.experimental.changedIds.length,
			fallback:b.experimental.fallback,baselineViolations:av.length,experimentalViolations:bv.length,
			baselineMs,evidenceMs,changed:b.experimental.changedIds});
	}
	assert.equal(disagreements, rows.reduce((n,r)=>n+r.candidates,0), 'every disagreement has a trace');
	console.log('EVIDENCE_AB_REJECTIONS ' + JSON.stringify(Object.fromEntries(rejectionCounts)));
	assert.ok(rows.length >= 20, 'expected substantial real-page fixture coverage');
	for (const row of rows) console.log('EVIDENCE_AB_PAGE ' + JSON.stringify(row));
	console.log('EVIDENCE_AB_TOTAL ' + JSON.stringify({
		pages:rows.length, duplicateFixtures:files.length-rows.length,
		blocks:rows.reduce((n,r)=>n+r.blocks,0), candidates:rows.reduce((n,r)=>n+r.candidates,0),
		accepted:rows.reduce((n,r)=>n+r.accepted,0),applied:rows.reduce((n,r)=>n+r.applied,0),
		changedPages:rows.filter(r=>r.applied>0).length,fallbackPages:rows.filter(r=>r.fallback).length,
		baselineViolations:rows.reduce((n,r)=>n+r.baselineViolations,0),experimentalViolations:rows.reduce((n,r)=>n+r.experimentalViolations,0),
		baselineMs:rows.reduce((n,r)=>n+r.baselineMs,0),evidenceMs:rows.reduce((n,r)=>n+r.evidenceMs,0)
	}));
});
