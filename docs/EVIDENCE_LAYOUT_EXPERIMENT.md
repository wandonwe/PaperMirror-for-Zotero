# Evidence-driven layout experiment (phase 1)

Base: 9a71ba75b9d33a002f6c0e04b81bfd253808f329. Shadow-only prototype, no changes to default parser, translation, rendering or cache.

The existing DocumentIR validator is reused. PageLedger tracks lifecycle, not semantic ownership. semanticSpans handles glyph semantics and is not replaced.

The prototype copies text-span input and scores candidates against existing block ownership. Scores are uncalibrated heuristic weights, not probabilities. It does not yet implement independent raw-span detection, full visual figures, global optimization, cross-page graph, OCR, or production arbitration. Character totals are diagnostic only: normalization and intentional exclusions prevent interpreting them as recall.

Run npm test on the base and experiment. For corpus evaluation run the existing corpus tool with --evidence on the experiment, and compare the same PDFs with --compare against base output. Use --edges consistently. Review candidate disagreements against manually labeled pages; identical legacy outputs are a safety check, not evidence of higher accuracy. Corpus tool omits some actual reader visual evidence; true browser tests remain necessary. Do not commit private PDFs or text outputs.

Acceptance before enabling decisions: zero unexpected content loss, no new IR violations, labeled per-class accuracy and reading-order improvements, and measured latency/memory on the same hardware. No release or main merge.

## Phase 3
Raw-span roles are proposed before using legacy classifications, then linked by unique ink ownership and aggregated as a bounded vote. Margin and image-text signals are tentative and do not establish semantic truth. No actual block rewrite is enabled. The experiment workflow runs typecheck and tests on branch pushes; corpus and labeled evaluation remain required. Geometry matching currently scans all block line rectangles and must be profiled on dense pages.

## Phase 4
Conservative page-level arbitration produces accepted/deferred/protected/unchanged shadow decisions. Any IR violation blocks changes; ambiguous or contested ink ownership abstains. Protected source semantics cannot be overridden. Only heading/paragraph transitions with raw consensus are eligible. This is not a global optimization solver or a new rendered parser; accepted decisions are diagnostic and require labeled evaluation before application.

## Phase 5
Page-local scene graph links explicit table IDs, preceding headings within columns, and tentative figure-caption candidates to image obstacles. Ambiguous spatial ties abstain. Image obstacles are not complete figure detections. The graph is diagnostic only; it does not infer cross-page links or alter reading order. Existing corpus input omits image obstacles, so caption-link evaluation requires richer inputs or browser fixtures.

## Phase 6
Move shared subject types into a leaf module to remove the resolver/layout import cycle (CI found one failing cycle test in phase 4). Add diagnostic local spacing refinement for ambiguous heading proposals; it never upgrades arbitration or changes rendered blocks. No accuracy claim until labeled evaluation.

## Phase 7: offline A/B output
Run the same branch corpus twice, once with no evidence flags and once with --evidence-apply, using the same PDF directory and --edges settings, separate output directories, and --compare pointing to the first run. Both outputs now contain block types, and the comparator detects type changes when both fingerprints have them. Old fingerprints remain comparable for text/mode/reference only. The apply path permits only accepted heading/paragraph transitions, rechecks IR and protected fields, and falls back atomically on unsafe changes. No production reader integration; no accuracy or latency claims. The baseline is shared by both paths, not an independently implemented parser. Local refinement remains diagnostic.

## Phase 8: historical PDF span fixture A/B gate
The new integration test runs both paths against all bundled layout span dumps, deduplicated by geometry/text hash. It verifies exact baseline parity, no non-type changes, no additional IR violations, and logs per-page and aggregate counts and exploratory timings as EVIDENCE_AB_PAGE / EVIDENCE_AB_TOTAL. The inputs are historical PDF extracts, not fresh full PDFs or independent labeled truth; fixed 10pt context, absent full-document style and image obstacles, and fixed timing order limit interpretation. No accuracy claim. The CI must pass before progressing to labeled analysis.

## Phase 9: measured baseline and rejection audit
CI run 46593467340 (commit 2e36b363e8f39086245950a3dce9bb97a490655e) passed 2227/2227 tests. Deduplicated fixtures: 40 pages (2 duplicates excluded; includes one synthetic sample), 1468 blocks, 50 differing candidate classifications, 0 accepted/applied, 0 changed pages, 0 fallback pages, 0 IR violations on either path. Exact non-type field equality held. Summed single-pass time A=2731.40945 ms, B=3269.00084 ms (+19.7%); this is not a controlled benchmark. No accuracy improvement demonstrated. The two largest disagreement pages are goenka2016-p1 (12) and radiology2026-p13 (8). Do not loosen thresholds based on this aggregate alone.
New CI diagnostics emit one trace per disagreement, including block ID, order, source text hash (no text), ink rectangles, candidates, raw consensus, refinement and rejection reason. Use these traces with the repository fixtures to review actual errors before changing policies. This iteration does not alter parser behavior or claim independent ground truth.

## Phase 10: rejection audit and font-evidence correction
CI 46594279743 passed. 50 disagreements: 46 ambiguous heading-to-paragraph proposals (all score 4 vs 3, all local refinement insufficient), 3 unsupported list-to-paragraph proposals, 1 protected title-to-paragraph. A=2684.668873 ms, B=3221.340355 ms, zero applied changes. Inspection of existing snapshot text at matching reading indices on goenka2016-p1 and radiology2026-p13 shows mixed cases: abstract labels and genuine section headings, author metadata, table labels and likely paragraph fragments. Snapshots are not independent ground truth; no accuracy count assigned. Suppress short or bold body-size-only paragraph proposals and remove the duplicate block font-size paragraph vote. The 80-character threshold is an uncalibrated conservative diagnostic heuristic, not a validated semantic boundary. No arbitration thresholds or protection rules changed. Next run must quantify residual disagreements and evaluate independently labeled cases, including false negatives.

## Independent line-fragment experiment
CI 46595757074 passed 2228 tests; 40 deduplicated pages, 1468 blocks, zero candidate differences and zero applied changes, no IR violations. Added a raw atom line-fragment detector before legacy segmentation. It uses fixed vertical row anchors, relative gap splits and optional document gutters converted to user space. Every atom must appear exactly once in a line or excluded list in fixture CI. No output modifications or reading-order claims; horizontal text assumption, heuristic gap/row thresholds, no table/rotation awareness and quadratic worst-case row lookup. Coverage does not establish segmentation correctness. Next evaluate line groupings against independent labels before using them to regroup blocks.

## Independent raw region proposals
CI 46598006607 passed 2231 tests. Across 40 unique fixture pages: 6744 atoms, 3893 raw line fragments, 9 excluded atoms, exact atom partition, zero A/B output changes or IR violations. Single-pass A=1671.751684 ms, B=1880.257373 ms. New region proposals link only unique mutual vertical neighbors with compatible line height, horizontal alignment, width, gap and gutter constraints. Each line is assigned exactly once; competing neighbors abstain. Four synthetic tests exercise columns, gaps, ambiguity and gutters. Conservative geometry-only grouping may fragment paragraphs and cannot distinguish table rows or headings with similar geometry. No production output changes; no accuracy claim. Independent annotations remain necessary.
