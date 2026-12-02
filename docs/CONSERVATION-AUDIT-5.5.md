# Text conservation audit (5.5)

The corpus tool now records, for every page, which extracted text spans no block owns, which spans two or more blocks own, and which `validatePageIR` invariants fail. Results go to `<out>/conservation/<doc>.json`. They hold span indices and counts only, never text. The module is `src/reader/conservationAudit.ts`. It is a port of `auditGeometry` from the archived evidence-driven-layout experiment (2eba53f), and the plugin does not use it yet.

Ownership is judged by each block's line rectangles (`lineRectsPdf`). A span is owned when one line covers at least 80% of its area. Block bounding boxes are not used, because a region box can cover unrelated text next to it.

## Baseline: main 5.3.0, 40 PDFs, 1675 pages, with table edges

| Measure | Value |
| --- | --- |
| Spans with visible text | 256,687 |
| Unowned | 4,099 spans (44,355 characters) |
| Multiply owned | 301 spans (273 of them in 3200) |
| Pages with IR violations | 15 |

Adding the audit changes no structure output: compared with 5.3.0, 0 of 1675 pages changed.

## What the unowned spans are

The buckets below are exclusive and assigned in this order.

| Bucket | Spans | Characters | Verdict |
| --- | --- | --- | --- |
| A. Rotated table pages: 2897 p15–16, 3386 p9–10 (table rotated on an upright page), 3145 p20–21 (page /Rotate 90) | 1,039 | 9,339 | **Known limitation (since 5.0).** Sideways text is left out on purpose and the reader is told the table stays in the source language (`sidewaysBodyChars`, `ROTATED_TABLE_MIN_CHARS`). Not silent, but untranslated. |
| B. Download watermarks and sidebars ("Downloaded from …", "Author Manuscript", "ACCEPTED MANUSCRIPT") | 467 + 58 | 24,673+ | Reasonable drop |
| C. Page margin: page numbers, running heads | 153 | 1,465 | Reasonable drop |
| D. Copyright and licence lines | 24 + 19 | 724+ | Reasonable drop |
| E. Table source notes ("Adapted from …", "Reprinted from …"), 2852 p12, p27 | 2 | 44 | Minor defect: attribution lost |
| F. Text inside figures: axis labels, ticks, panel letters, plot dots drawn as text | 2,333 | 6,577 | Reasonable drop. One display-formula operator (3200 p224) is lost with them. |
| G. Dot leaders (3281) | 4 | — | Reasonable drop |

A is the largest block of untranslated content: about 1,000 spans across 6 pages in 3 documents. It is deliberate since 5.0, and the reader is told about it, so it should be recorded as a reasoned drop rather than counted as a loss. Translating it means turning the sideways runs upright and parsing them as a table, which is a feature, not a bug fix.

## Multiply-owned spans

- 3200 (a mathematics book): 273 spans on 107 pages. These are formula glyphs such as `)`, `1`, `n`, `−` and `→∞` that both a display-formula block and the neighbouring paragraph claim. The text may appear twice in the translation. Not checked on the device yet.
- 3132 p4 (14 spans), 3247 (8), 3322 (3), 3084 (2), 3036 (1): small overlaps.

## IR violations (15 pages)

| Invariant | Pages |
| --- | --- |
| `region-boundary`: table cell line outside its region | 2852 p12, p26, p37; 3098 p1; 3332 p4, p7 |
| `region-boundary`: region line outside its region | 2721 p4 (4 regions); 2852 p14, p31, p55; 3386 p7 (2 regions) |
| `region-role`: panel title ownership changed role | 3035 p3; 3036 p3, p4 |
| `region-role`: paired-abbreviation heading | 3322 p2 |

These are inconsistencies inside the IR, not lost text. Each needs a look at which builder writes the out-of-region line.

## By span id (TRACE P1.6)

Every run now carries its index (`sid`) and every block lists the runs it holds (`sourceSpanIds`), so ownership no longer depends on geometry. Every place that leaves a run out on purpose records why (`drops` on the page result). Results, same 40 PDFs:

| Measure | Value |
| --- | --- |
| Unowned runs | 4,120 |
| Multiply owned | 0 (the 273 in 3200 were a geometric artefact: overlapping line boxes around single glyphs) |
| Blocks without span ids | 0 |
| Unowned without a reason | **0** |

| Reason | Runs | What it is |
| --- | --- | --- |
| `fragment` | 2,037 | A one-character paragraph outside any table grid: figure ticks and panel letters, plot dots, and some lost formula glyphs (sub/superscripts, the 3200 p224 operator) |
| `rotated-table` | 1,039 | Known limitation since 5.0 (bucket A) |
| `sideways` | 741 | Vertical journal strips and sidebars |
| `boilerplate` | 149 | Copyright, licence and "personal use only" lines |
| `decorative-rule` | 96 | Dot leaders and rules drawn as text |
| `watermark` | 58 | Manuscript stamps |

`fragment` is the one bucket that still mixes reasonable drops with real loss. Separating them (a glyph inside a display-formula's box is a loss, a tick inside a figure is not) is part of P2.6.

## Next

1. ~~Record reasons for deliberate drops~~ Done (P1.6).
2. Rotated tables: a local refiner that turns sideways runs upright and hands them to the table parser.
3. Split `fragment` into figure text and formula glyphs (P2.6).
4. Make "no unowned run without a reason" and "unowned per reason must not grow" corpus gates.
