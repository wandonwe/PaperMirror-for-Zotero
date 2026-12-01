import type { SourceBlock } from '../types/models';
import type { SpanPage, PageContext, PageStructure } from './pagePipeline';
import { structureSpanPage } from './pagePipeline';
import { collectGeometry, auditGeometry, type GeometryAudit } from './evidenceGeometry';
import { proposeRawRoles, rawConsensus, type RawProposal, type RawConsensus } from './evidenceProposals';
import { resolvePageSubjects, type Resolution } from './evidenceResolver';
import { buildPageScene, type PageScene } from './evidenceScene';
import type { Subject, SubjectKind, Candidate } from './evidenceTypes';
import { refineDeferred, type Refinement } from './evidenceRefinement';
import { applyEvidenceOutput, type ExperimentalOutput } from './evidenceOutput';
import { detectRawLines, type RawLineResult } from './evidenceLines';
import { detectRawRegions, type RawRegion } from './evidenceRegions';
import { classifyRawRegions, type RegionSubject } from './evidenceRegionSubjects';
import { alignRawRegions, type RegionAlignment } from './evidenceRegionAlignment';
import { associateRawFigures, type FigureAssociation } from './evidenceFigureAssociation';
import { orderRawRegions, type RawReadingOrder } from './evidenceReadingOrder';
import { inferRawGutters, type GutterProposal } from './evidenceGutters';
import { inspectSpanningConflicts, type SpanningConflict } from './evidenceSpanningConflicts';
import { refineWithGutters } from './evidenceGutterRefinement';
import { auditGutterSupport, type GutterSupportAudit } from './evidenceGutterSupportAudit';
import { localizeGutters, type LocalGutter } from './evidenceLocalGutters';
import { detectReferenceStarts, type ReferenceStart } from './evidenceReferenceStarts';
import { groupReferenceEntries, type ReferenceEntryCandidate } from './evidenceReferenceEntries';
import { validatePageIR } from '../ir/documentIR';

export type { Subject, SubjectKind, Candidate } from './evidenceTypes';
export interface EvidenceReport {
  readonly geometry: GeometryAudit;
  readonly rawLines: RawLineResult;
  readonly rawRegions: readonly RawRegion[];
  readonly regionSubjects: readonly RegionSubject[];
  readonly regionAlignment: readonly RegionAlignment[];
  readonly figureAssociations: readonly FigureAssociation[];
  readonly rawReadingOrder: RawReadingOrder;
  readonly inferredGutters: readonly GutterProposal[];
  readonly localGutters: readonly LocalGutter[];
  readonly referenceStarts: readonly ReferenceStart[];
  readonly referenceEntries: readonly ReferenceEntryCandidate[];
  readonly gutterSupportAudit: readonly GutterSupportAudit[];
  readonly gutterRefinement?: ReturnType<typeof refineWithGutters>;
  readonly spanningConflicts: readonly SpanningConflict[];
  readonly inferredReadingOrder: RawReadingOrder;
  readonly scene: PageScene;
  readonly refinements: readonly Refinement[];
  readonly resolutions: readonly Resolution[];
  readonly rawProposals: readonly RawProposal[];
  readonly rawConsensus: readonly RawConsensus[];
  readonly subjects: readonly Subject[];
  readonly sourceSpans: number;
  readonly sourceCharacters: number;
  readonly baselineCharacters: number;
  readonly changedCandidates: number;
  readonly ambiguousSubjects: number;
  readonly violations: ReturnType<typeof validatePageIR>;
}
function baselineKind(b: SourceBlock): SubjectKind {
  if (b.isReference) return 'reference';
  if (b.tableRow !== undefined && b.tableCol !== undefined) return 'table-cell';
  if (b.sourceRegion?.kind === 'page-furniture') return 'furniture';
  if (b.sourceRegion?.kind === 'legend-item') return 'legend';
  return b.type;
}
function candidates(b: SourceBlock, bodySize: number, raw?: RawConsensus): Candidate[] {
  const votes = new Map<SubjectKind, { score: number; reasons: string[] }>();
  const vote = (kind: SubjectKind, score: number, reason: string) => {
    const v = votes.get(kind) ?? { score: 0, reasons: [] };
    v.score += score; v.reasons.push(reason); votes.set(kind, v);
  };
  const base = baselineKind(b);
  vote(base, 3, 'legacy-classification');
  if (b.isReference) vote('reference', 8, 'reference-state');
  if (b.tableRow !== undefined && b.tableCol !== undefined)
    vote('table-cell', b.tableConfidence === 'strong' ? 8 : 5, 'table-model');
  const region = b.sourceRegion?.kind;
  if (region === 'caption') vote('caption', 5, 'caption-owner');
  if (region === 'page-furniture') vote('furniture', 7, 'furniture-owner');
  if (region === 'legend-item') vote('legend', 7, 'legend-owner');
  if (region === 'body-column') vote('paragraph', 2, 'body-column');
  if (region === 'list-entry') vote('list', 4, 'list-owner');
  if (/^(?:fig(?:ure)?\.?|table)\s+\d+\s*[.:]/i.test(b.sourceText.trim()))
    vote('caption', 3, 'numbered-caption-prefix');
  if (bodySize > 0 && b.fontSize && b.fontSize >= bodySize * 1.3 && b.sourceText.length < 180)
    vote('heading', 2, 'relative-font-size');
  // A body-sized font is compatible with headings. Do not count the same
  // size signal twice or treat it as positive semantic paragraph evidence.
  // Correlated geometry/font signals are not independent votes. Keep raw
  // consensus as one bounded contribution and never promote image text to a figure.
  if (raw && raw.role !== 'unknown' && raw.role !== 'image-text' && raw.observed >= 8)
    vote(raw.role, 3, 'raw-span-consensus');
  // Inline formula runs are subordinate evidence, not a page-block classification.
  return [...votes].map(([kind,v]) => ({kind, ...v}))
    .sort((a,b) => b.score - a.score || Number(b.kind === base) - Number(a.kind === base)
      || a.kind.localeCompare(b.kind));
}
export function inspectSubjects(blocks: readonly SourceBlock[], bodySize: number, consensus: readonly RawConsensus[] = []): Subject[] {
  const byId = new Map(consensus.map(c => [c.blockId, c]));
  return blocks.map(b => {
    const ranked = candidates(b, bodySize, byId.get(b.id));
    const first = ranked[0]!;
    const second = ranked[1];
    return { blockId: b.id, candidates: ranked, selected: first.kind,
      ambiguous: first.score < 5 || (!!second && first.score - second.score < 3) };
  });
}
export function compareEvidencePage(page: SpanPage, context: PageContext): {
  baseline: PageStructure; report: EvidenceReport; experimental: ExperimentalOutput;
} {
  // Copy raw input before the legacy parser runs; preserve the caller's evidence.
  const atoms = collectGeometry(page, context.bodyFontSize, context.obstacles);
  const rawLines = detectRawLines(atoms, context.knownGutters?.map(x => x + (page.origin?.[0] ?? 0)));
  const rawRegions = detectRawRegions(rawLines.lines, context.knownGutters?.map(x => x + (page.origin?.[0] ?? 0)));
  const regionSubjects = classifyRawRegions(rawRegions, rawLines.lines, atoms, page.items.map(s=>s.text));
  const referenceStarts = detectReferenceStarts(rawLines.lines,page.items.map(s=>s.text));
  const inferredGutters = inferRawGutters(rawRegions, regionSubjects, page.pageWidth);
  const raw = page.items.map(s => ({...s, rect: [...s.rect] as typeof s.rect}));
  const baseline = structureSpanPage({...page, items: raw}, context);
  const geometry = auditGeometry(atoms, baseline.blocks);
  const rawProposals = proposeRawRoles(geometry);
  const consensus = rawConsensus(geometry, rawProposals);
  const subjects = inspectSubjects(baseline.blocks, context.bodyFontSize, consensus);
  const violations = validatePageIR({pageIndex: context.pageIndex, blocks: baseline.blocks});
  const resolutions = resolvePageSubjects(baseline.blocks, subjects, geometry, violations);
  return { baseline, experimental: applyEvidenceOutput(baseline, resolutions, context.pageIndex), report: {
    subjects,
    resolutions,
    refinements: refineDeferred(baseline.blocks, subjects, resolutions, geometry, context.bodyFontSize),
    scene: buildPageScene(baseline.blocks, context.obstacles ?? [], resolutions),
    geometry,
    rawLines,
    rawRegions,
    regionSubjects,
    inferredGutters,
    referenceStarts,
    referenceEntries: groupReferenceEntries(rawLines.lines,referenceStarts,page.items.map(s=>s.text)),
    localGutters: localizeGutters(inferredGutters,rawRegions,rawLines.lines,regionSubjects,page.pageWidth),
    gutterSupportAudit: auditGutterSupport(inferredGutters,rawLines.lines,page.items.map(s=>s.text)),
    ...(inferredGutters.length ? {gutterRefinement: refineWithGutters(atoms,rawLines,page.items.map(s=>s.text),inferredGutters.map(g=>g.x))} : {}),
    spanningConflicts: inspectSpanningConflicts(rawRegions, rawLines.lines, regionSubjects, inferredGutters.map(g=>g.x)),
    inferredReadingOrder: orderRawRegions(rawRegions, inferredGutters.map(g=>g.x)),
    rawReadingOrder: orderRawRegions(rawRegions, context.knownGutters?.map(x => x + (page.origin?.[0] ?? 0))),
    figureAssociations: associateRawFigures(rawRegions, rawLines.lines, regionSubjects, page.items.map(s=>s.text), context.obstacles ?? []),
    regionAlignment: alignRawRegions(rawRegions, rawLines.lines, geometry),
    rawProposals,
    rawConsensus: consensus,
    sourceSpans: page.items.length,
    sourceCharacters: page.items.reduce((n,s) => n + s.text.length,0),
    baselineCharacters: baseline.blocks.reduce((n,b) => n + b.sourceText.length,0),
    changedCandidates: subjects.filter((s,i) => s.selected !== baselineKind(baseline.blocks[i]!)).length,
    ambiguousSubjects: subjects.filter(s => s.ambiguous).length,
    violations
  }};
}
