/**
 * TRACE P1.2 · structure evaluation against gold pages (docs/eval/SPEC.md).
 *
 *   node scripts/eval/eval.mjs --gold <dir> --pdfs <dir> --cache <dir> [--validation] [--report <file>]
 *        [--by publisher|columns|length|citation [--manifest docs/eval/sample-v1.json]] [--confusion]
 *   node scripts/eval/eval.mjs --gold <dir> --pdfs <dir> --cache <dir> --lint [--list-to <file>]   (SPEC rule slips to review)
 *        [--rules-only] [--no-images] [--refiners a,b]   (default: as the plugin runs)
 *   node scripts/eval/eval.mjs --gold <dir> --agree <retest dir> --pdfs <dir> --cache <dir>
 *   node scripts/eval/eval.mjs --prelabel <doc>:<page>[,<page>…] --pdfs <dir> --cache <dir> --out <dir>
 *
 * Runs every document that has gold pages through the same pipeline as the
 * corpus tool (scripts/corpus/docPipeline.ts, border grids included), scores the
 * gold pages and prints the summary. `--cache` is a corpus output directory: the
 * extracted runs are read from <cache>/spans and <cache>/edges (and written there
 * on a miss). With `--validation` only the totals are printed — no page, no
 * document, no per-page file — so the validation set can be scored without being
 * looked at. (It was called the blind set until 6.0; `--blind` still works. Its
 * totals have informed decisions, so it is no longer blind: a held-out set that
 * nothing is decided on is the lockbox, SPEC.md §7.1.)
 *
 * `--by <tag>` breaks the scores down by a manifest tag. On the validation set
 * groups under 3 documents are pooled, and a pool still under 3 is withheld.
 *
 * `--agree` scores a re-annotation (test–retest) against the first one: the
 * pages present in both directories, the retest standing in for the pipeline.
 *
 * `--prelabel` writes draft gold pages from the pipeline's output for the
 * annotator to correct (status "prelabel").
 *
 * Gold pages and reports hold run indices, coordinates and counts only. The
 * PDFs are copyrighted and stay outside the repository.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEdges, readImages, readSpans, structureDocument, type Extracted } from '../corpus/docPipeline';
import { validateGold, type GoldPage } from '../../src/eval/gold';
import { goldAsBlocks, linksWithin, scoreLinks, scorePage, summarize, type LinkScore, type LinkVerdict, type PageScore } from '../../src/eval/score';
import { prelabelPage } from '../../src/eval/prelabel';
import { continuityLinks } from '../../src/translation/sourceContinuity';
import type { PageStructure } from '../../src/reader/pagePipeline';
import { builtinRefiners } from '../../src/reader/refine/builtin';
import { evalConfigFromArgs, withoutVs, type EvalConfig } from '../../src/eval/config';
import { bootstrap, pool, type DocScore, type Metric } from '../../src/eval/bootstrap';
import { lintGoldPage } from '../../src/eval/lint';
import { directionByDocument, groupByTag, manifestTags, MIN_SUPPORT_DOCS } from '../../src/eval/governance';
import { NO_REFINERS, refinerSignature, type RefinerSet } from '../../src/reader/refine/registry';
import type { RefineMode } from '../../src/reader/refine/types';

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}
const BLIND = process.argv.includes('--validation') || process.argv.includes('--blind');
const BY = arg('by');
const CONFUSION = process.argv.includes('--confusion');
/** 5.7: `--links` prints every missed and false sentence link with the text at its seam. Development set only: it shows pages. */
const LINKS = process.argv.includes('--links');
/**
 * `--disputes <file.json>`: writes the seams where the prediction and the gold
 * disagree, with the text on both sides, for a reader to judge in
 * link-review.mjs. Adds to the file if it exists, so two versions of the rules
 * can be pooled and judged without saying which one drew a link. Prints the
 * count only, so it is allowed on the validation set.
 */
const DISPUTES = arg('disputes');
if (LINKS && BLIND) throw new Error('--links lists pages; it is not allowed on the validation set');
/**
 * TRACE 6.0 (A1): scored as the plugin runs by default (src/eval/config.ts).
 * Pre-labels (`--prelabel`) keep the rules-only, image-free pipeline the
 * annotation started from, so the annotators' starting point does not move.
 */
const CONFIG = evalConfigFromArgs(withoutVs(process.argv));
/** `--vs "<flags>"`: score the same documents a second way and report the paired difference. */
const VS = arg('vs') !== undefined ? evalConfigFromArgs(arg('vs')!.split(/\s+/).filter(Boolean)) : undefined;
let REFINE: RefineMode = 'off', IMAGES = true, REFINERS: RefinerSet = NO_REFINERS;
function useConfig(c: EvalConfig): void {
	const configured = builtinRefiners(c.refiners);
	REFINERS = configured.refiners;
	REFINE = c.shadow ? 'shadow' : configured.mode;
	IMAGES = c.images;
}
useConfig(CONFIG);
/** The configuration a score was made with, printed above it. */
export const evalConfig = () => `images ${IMAGES ? 'on' : 'off'}; refiners ${refinerSignature(REFINERS) || 'none'} (${REFINE})`;

async function runDoc(doc: string, pdfDir: string, cache: string, asPrelabel = false): Promise<{ extracted: Extracted[]; results: PageStructure[] }> {
	mkdirSync(join(cache, 'spans'), { recursive: true });
	mkdirSync(join(cache, 'edges'), { recursive: true });
	const pdf = join(pdfDir, `${doc}.pdf`);
	if (!existsSync(pdf) && !existsSync(join(cache, 'spans', `${doc}.json`))) throw new Error(`${doc}: no PDF and no cached runs`);
	const spans = await readSpans(pdf, join(cache, 'spans'));
	spans.edges = await readEdges(pdf, join(cache, 'edges'));
	if (IMAGES && !asPrelabel) {
		mkdirSync(join(cache, 'images'), { recursive: true });
		spans.images = await readImages(pdf, join(cache, 'images'));
	}
	const extracted: Extracted[] = [], results: PageStructure[] = [];
	structureDocument(spans, (e, i, r) => {
		extracted[i] = e;
		results[i] = r;
	}, REFINE !== 'off' && !asPrelabel ? { refine: REFINE, refiners: REFINERS } : {});
	return { extracted, results };
}

async function prelabel(spec: string, pdfDir: string, cache: string, out: string): Promise<void> {
	const [doc, list] = spec.split(':');
	const pages = (list ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
	if (!doc || !pages.length) throw new Error('--prelabel <doc>:<page>[,<page>…]');
	const { extracted, results } = await runDoc(doc, pdfDir, cache, true);
	const links = continuityLinks(results.map(r => r.blocks));
	const earlier = new Map<string, { page: number; id: string }>();
	mkdirSync(out, { recursive: true });
	for (const p of pages) {
		const r = results[p - 1];
		if (!r) throw new Error(`${doc}: no page ${p}`);
		const g = prelabelPage(doc, p, extracted[p - 1]!, r.blocks, r.drops, links, earlier);
		const file = join(out, `${doc}-p${p}.gold.json`);
		if (existsSync(file)) {
			console.log(`${file}: exists, not overwritten`);
			continue;
		}
		writeFileSync(file, JSON.stringify(g, null, '\t').replace(/\[\s*([-\d.,\s]+?)\s*\]/g, (_, x: string) => `[${x.split(/,\s*/).join(', ')}]`) + '\n');
		console.log(`${file}: ${g.blocks.length} blocks, ${g.regions.length} regions, ${g.ignore.reduce((n, i) => n + i.spans.length, 0)} ignored runs`);
	}
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function printLinkErrors(doc: string, l: LinkScore, results: readonly PageStructure[]): void {
	const at = (id: string | undefined) => {
		for (const r of results) {
			const i = r.blocks.findIndex(b => b.id === id);
			if (i >= 0) return { b: r.blocks[i]!, i };
		}
		return undefined;
	};
	const show = (id: string | undefined, end: boolean) => {
		const hit = at(id);
		if (!hit) return `${id ?? 'no block'}`;
		const { b, i } = hit, t = b.sourceText.replace(/\s+/g, ' ').trim(), box = b.boundingBox;
		const where = box ? `x${Math.round(box.x)} y${Math.round(box.y)} w${Math.round(box.width)} h${Math.round(box.height)}` : '';
		return `[${b.id} #${i} ${b.type} ${b.sourceRegion?.kind ?? '-'} col ${b.column ?? '-'} ${where} ${b.fontSize ?? '-'}pt] ${end ? '…' + t.slice(-60) : t.slice(0, 60) + '…'}`;
	};
	for (const e of l.details ?? []) console.log(`LINK ${e.kind} ${doc} ${e.goldFrom}>${e.goldTo}\n    ${show(e.from, true)}\n    ${show(e.to, false)}`);
}

interface Dispute {
	set: string;
	doc: string;
	from: string;
	to: string;
	before: string;
	after: string;
}
function addDisputes(out: Record<string, Dispute>, set: string, doc: string, l: LinkScore, gold: readonly GoldPage[], extracted: readonly Extracted[]): void {
	const text = (q: string) => {
		const m = /^p(\d+):(.+)$/.exec(q)!;
		const block = gold.find(g => g.page === Number(m[1]))?.blocks.find(b => b.id === m[2]);
		return block?.spans.map(s => extracted[Number(m[1]) - 1]![s]?.text ?? '').join(' ').replace(/\s+/g, ' ').trim() ?? '';
	};
	for (const e of l.details ?? []) {
		out[`${set} ${doc} ${e.goldFrom}>${e.goldTo}`] ??= { set, doc, from: e.goldFrom, to: e.goldTo, before: text(e.goldFrom).slice(-260), after: text(e.goldTo).slice(0, 260) };
	}
}

async function evaluate(goldDir: string, pdfDir: string, cache: string): Promise<void> {
	const gold = readdirSync(goldDir).filter(f => f.endsWith('.gold.json')).sort().map(f => JSON.parse(readFileSync(join(goldDir, f), 'utf8')) as GoldPage);
	const byDoc = new Map<string, GoldPage[]>();
	for (const g of gold) byDoc.set(g.doc, [...(byDoc.get(g.doc) ?? []), g].sort((a, b) => a.page - b.page));
	const scores: PageScore[] = [];
	const links: LinkScore = { tp: 0, fp: 0, fn: 0, merged: 0, unjudged: 0 };
	const reviewFile = join(goldDir, 'link-review.json');
	const verdicts = existsSync(reviewFile) ? JSON.parse(readFileSync(reviewFile, 'utf8')) as LinkVerdict[] : [];
	const disputes: Record<string, Dispute> = DISPUTES && existsSync(DISPUTES) ? JSON.parse(readFileSync(DISPUTES, 'utf8')) as Record<string, Dispute> : {};
	let invalid = 0;
	const status: Record<string, number> = {};
	const perDoc: DocScore[] = [], perDocVs: DocScore[] = [];
	for (const [doc, pages] of byDoc) {
		if (VS) {
			useConfig(VS);
			const other = await runDoc(doc, pdfDir, cache);
			const ok = pages.filter(g => other.extracted[g.page - 1] && !validateGold(g, other.extracted[g.page - 1]!).length);
			perDocVs.push({
				doc,
				pages: ok.map(g => scorePage(g, other.extracted[g.page - 1]!, other.results[g.page - 1]!.blocks)),
				links: scoreLinks(ok, new Map(ok.map(g => [g.page, other.results[g.page - 1]!.blocks])), continuityLinks(other.results.map(x => x.blocks)), verdicts.filter(v => v.doc === doc))
			});
			useConfig(CONFIG);
		}
		const { extracted, results } = await runDoc(doc, pdfDir, cache);
		const docScores: PageScore[] = [];
		const valid: GoldPage[] = [];
		for (const g of pages) {
			const runs = extracted[g.page - 1], r = results[g.page - 1];
			const errors = runs ? validateGold(g, runs) : [`no page ${g.page}`];
			if (errors.length) {
				invalid++;
				if (!BLIND) console.log(`${doc} p${g.page}: invalid gold — ${errors.slice(0, 3).join('; ')}`);
				continue;
			}
			status[g.status] = (status[g.status] ?? 0) + 1;
			valid.push(g);
			docScores.push(scorePage(g, runs!, r!.blocks));
		}
		// A link to an earlier page must name a block annotated there (the page-local check cannot see it).
		for (const g of valid) {
			for (const b of g.blocks) {
				const m = /^p(\d+):(\S+)$/.exec(b.continues ?? '');
				if (!m) continue;
				const target = valid.find(x => x.page === Number(m[1]));
				if (!BLIND && !target?.blocks.some(x => x.id === m[2])) {
					console.log(`${doc} p${g.page}: block ${g.blocks.indexOf(b) + 1} continues ${b.continues}, which is not an annotated block`);
				}
			}
		}
		const l = scoreLinks(valid, new Map(valid.map(g => [g.page, results[g.page - 1]!.blocks])), continuityLinks(results.map(x => x.blocks)), verdicts.filter(v => v.doc === doc));
		if (DISPUTES) addDisputes(disputes, goldDir, doc, l, valid, extracted);
		links.tp += l.tp;
		links.fp += l.fp;
		links.fn += l.fn;
		links.merged! += l.merged ?? 0;
		links.unjudged! += l.unjudged ?? 0;
		if (LINKS) printLinkErrors(doc, l, results);
		scores.push(...docScores);
		perDoc.push({ doc, pages: docScores, links: l });
		if (!BLIND) {
			for (const s of docScores) {
				const one = summarize([s]);
				console.log(`${doc} p${s.page}: blocks ${s.blocks.matched}/${s.blocks.gold} matched (pred ${s.blocks.pred}), boundary F1 ${pct(one.boundaryF1)}, τ ${one.kendallTau.toFixed(2)}, lost ${pct(one.lostCharRate)}, tables ${s.tables.matched}/${s.tables.gold}`);
			}
		}
	}
	if (DISPUTES) {
		writeFileSync(DISPUTES, JSON.stringify(disputes));
		console.log(`disputed seams in ${DISPUTES}: ${Object.keys(disputes).length}`);
	}
	if (verdicts.length) console.log(`links judged with ${verdicts.length} verdicts from link-review.json`);
	const s = summarize(scores, links);
	console.log(`\nconfig: ${evalConfig()}`);
	console.log(`${BLIND ? 'validation set' : 'gold set'}: ${s.pages} pages scored${invalid ? `, ${invalid} invalid (not scored)` : ''}; status ${JSON.stringify(status)}`);
	console.log(`  block F1 ${pct(s.blockF1)}   exact blocks ${pct(s.exactBlockRate)}   boundary F1 ${pct(s.boundaryF1)}`);
	console.log(`  type macro-F1 ${pct(s.typeMacroF1)}   translate decision ${pct(s.translateAccuracy)}`);
	console.log(`  reading order τ ${s.kendallTau.toFixed(3)}   continuation link F1 ${pct(s.linkF1)}`);
	console.log(`  tables: recall ${pct(s.tableRecall)}, mean IoU ${s.tableMeanIoU.toFixed(3)}`);
	console.log(`  ownership ${pct(s.ownership)}   lost characters ${pct(s.lostCharRate)}   noise characters ${s.noiseChars}`);
	// TRACE 6.0 (A2): the corrected metrics, with 95% intervals by document (2000 draws, seed 60).
	const KEY: Metric[] = ['blockF1', 'blockF1Chars', 'boundaryKeptF1', 'typeMacroF1All', 'proseTau', 'linkF1', 'tableF1', 'contaminationRate'];
	const ci = bootstrap(perDoc, KEY);
	const band = (m: Metric, f: (v: number) => string) => `${f(s[m] as number)} [${f(ci[m]![0])}, ${f(ci[m]![1])}]`;
	const t3 = (v: number) => v.toFixed(3);
	console.log('corrected (95% interval by document):');
	console.log(`  block F1 ${band('blockF1', pct)}   by characters ${band('blockF1Chars', pct)}   boundary F1 (kept runs) ${band('boundaryKeptF1', pct)}`);
	console.log(`  type macro-F1 (all gold blocks) ${band('typeMacroF1All', pct)}   prose τ ${band('proseTau', t3)}   table-cell τ ${t3(s.tableTau)}`);
	console.log(`  links ${band('linkF1', pct)} (${s.linkMerged} held by merging, ${s.linkUnjudged} predicted links not judged)`);
	console.log(`  tables: precision ${pct(s.tablePrecision)}, F1 ${band('tableF1', pct)}   zone contamination ${band('contaminationRate', pct)}`);
	if (VS) {
		const base = pool(perDocVs);
		const d = bootstrap(perDoc, KEY, { b: perDocVs });
		const sign = (v: number, f: (x: number) => string) => (v >= 0 ? '+' : '') + f(v);
		console.log(`difference against --vs "${arg('vs')}" (paired by document, 95% interval):`);
		for (const m of KEY) {
			const f = m === 'proseTau' ? t3 : pct;
			const dir = directionByDocument(perDoc, perDocVs, m, m === 'contaminationRate');
			console.log(`  ${m}: ${f(base[m] as number)} -> ${f(s[m] as number)}  Δ ${sign((s[m] as number) - (base[m] as number), f)} [${sign(d[m]![0], f)}, ${sign(d[m]![1], f)}]   documents better ${dir.better}, worse ${dir.worse}, same ${dir.same}`);
		}
	}
	if (CONFUSION) {
		// TRACE 6.0 (C2): what each gold type was predicted as, over all gold blocks. Totals only, so it is allowed on the validation set.
		const rows = new Map<string, Map<string, number>>();
		for (const d of perDoc) {
			for (const p of d.pages) {
				for (const [g, preds] of Object.entries(p.typesAll)) {
					const row = rows.get(g) ?? new Map<string, number>();
					for (const [t, n] of Object.entries(preds)) row.set(t, (row.get(t) ?? 0) + n);
					rows.set(g, row);
				}
			}
		}
		console.log('type confusion (gold → predicted, blocks):');
		for (const [g, row] of [...rows].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
			const total = [...row.values()].reduce((x, y) => x + y, 0);
			console.log(`  ${g} (${total}): ${[...row].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(', ')}`);
		}
	}
	if (BY) {
		const tags = manifestTags(JSON.parse(readFileSync(arg('manifest') ?? 'docs/eval/sample-v1.json', 'utf8')), BY);
		const { groups, withheld } = groupByTag(perDoc, doc => tags.get(doc), BLIND ? MIN_SUPPORT_DOCS : 1);
		console.log(`by ${BY}${BLIND ? ` (groups under ${MIN_SUPPORT_DOCS} documents pooled)` : ''}:`);
		for (const g of groups) {
			const x = g.summary;
			console.log(`  ${g.label}: ${g.docs} doc${g.docs === 1 ? "" : "s"}, ${g.pages} pages   block F1 ${pct(x.blockF1)}   prose τ ${x.proseTau.toFixed(3)}   type F1 ${pct(x.typeMacroF1All)}   table F1 ${pct(x.tableF1)}   links ${pct(x.linkF1)}`);
		}
		if (withheld) console.log(`  (${withheld} document${withheld === 1 ? '' : 's'} in groups too small to show)`);
	}
	const report = arg('report');
	if (report) writeFileSync(report, JSON.stringify(BLIND ? { validation: true, summary: s, invalid } : { summary: s, links, invalid, pages: scores }, null, 1));
}

async function agree(goldDir: string, retestDir: string, pdfDir: string, cache: string): Promise<void> {
	const read = (dir: string) => new Map(readdirSync(dir).filter(f => f.endsWith('.gold.json')).map(f => [f, JSON.parse(readFileSync(join(dir, f), 'utf8')) as GoldPage]));
	const first = read(goldDir), second = read(retestDir);
	const both = [...second.keys()].filter(f => first.has(f) && second.get(f)!.status !== 'prelabel').sort();
	const scores: PageScore[] = [];
	const links: LinkScore = { tp: 0, fp: 0, fn: 0 };
	const byDoc = new Map<string, string[]>();
	for (const f of both) byDoc.set(first.get(f)!.doc, [...(byDoc.get(first.get(f)!.doc) ?? []), f]);
	for (const [doc, files] of byDoc) {
		const { extracted } = await runDoc(doc, pdfDir, cache);
		const a: GoldPage[] = [], s: PageScore[] = [], predLinks: [string, string][] = [];
		const ok = files.filter(f => {
			const g = first.get(f)!, r = second.get(f)!, runs = extracted[g.page - 1]!;
			if (!validateGold(g, runs).length && !validateGold(r, runs).length) return true;
			console.log(`${doc} p${g.page}: invalid annotation, skipped`);
			return false;
		});
		const firsts = linksWithin(ok.map(f => first.get(f)!)), seconds = linksWithin(ok.map(f => second.get(f)!));
		for (let i = 0; i < ok.length; i++) {
			const g = firsts[i]!, r = seconds[i]!;
			const runs = extracted[g.page - 1]!;
			a.push(g);
			s.push(scorePage(g, runs, goldAsBlocks(r, runs)));
			for (const b of r.blocks) {
				if (!b.continues) continue;
				const m = /^(?:p(\d+):)?(\S+)$/.exec(b.continues)!;
				predLinks.push([`p${m[1] ?? r.page}:${m[2]}`, `p${r.page}:${b.id}`]);
			}
		}
		const l = scoreLinks(a, new Map(seconds.map(r => [r.page, goldAsBlocks(r, extracted[r.page - 1]!)])), predLinks);
		links.tp += l.tp;
		links.fp += l.fp;
		links.fn += l.fn;
		scores.push(...s);
	}
	const sum = summarize(scores, links);
	console.log(`test–retest agreement: ${sum.pages} pages`);
	console.log(`  block F1 ${pct(sum.blockF1)}   boundary F1 ${pct(sum.boundaryF1)}   type macro-F1 ${pct(sum.typeMacroF1)}`);
	console.log(`  reading order τ ${sum.kendallTau.toFixed(3)}   continuation link F1 ${pct(sum.linkF1)}   table mean IoU ${sum.tableMeanIoU.toFixed(3)}`);
	const pass = sum.blockF1 >= 0.9 && sum.boundaryF1 >= 0.9;
	console.log(pass ? '  ≥ 0.9 on block and boundary F1: the spec holds' : '  below 0.9: tighten the spec before annotating more (SPEC.md §6)');
	await anchoring(first, second, both, pdfDir, cache);
}

/**
 * TRACE 6.0 (A3, external review 3.3) · did the pre-label anchor the first
 * annotation? On pages re-annotated from blank, score both annotations against
 * the pre-label pipeline (rules only, no images). If the first annotation sits
 * much closer to it than the blank one does, the pre-label pulled answers its way.
 * The pipeline is today's, not the one the annotator saw, so a small gap is noise.
 */
export async function anchoring(first: Map<string, GoldPage>, second: Map<string, GoldPage>, files: string[], pdfDir: string, cache: string): Promise<void> {
	const blankFiles = files.filter(f => second.get(f)!.start === 'blank');
	if (!blankFiles.length) return;
	const fromPre: PageScore[] = [], fromBlank: PageScore[] = [];
	const byDoc = new Map<string, string[]>();
	for (const f of blankFiles) byDoc.set(first.get(f)!.doc, [...(byDoc.get(first.get(f)!.doc) ?? []), f]);
	for (const [doc, list] of byDoc) {
		const pre = await runDoc(doc, pdfDir, cache, true);
		for (const f of list) {
			const g = first.get(f)!, r = second.get(f)!;
			const runs = pre.extracted[g.page - 1], blocks = pre.results[g.page - 1]?.blocks;
			if (!runs || !blocks || validateGold(g, runs).length || validateGold(r, runs).length) continue;
			fromPre.push(scorePage(g, runs, blocks));
			fromBlank.push(scorePage(r, runs, blocks));
		}
	}
	const a = summarize(fromPre), b = summarize(fromBlank);
	console.log(`anchoring (${a.pages} pages re-annotated from blank; each annotation scored against the pre-label pipeline):`);
	console.log(`  block F1     first ${pct(a.blockF1)}   blank ${pct(b.blockF1)}   gap ${pct(a.blockF1 - b.blockF1)}`);
	console.log(`  boundary F1  first ${pct(a.boundaryF1)}   blank ${pct(b.boundaryF1)}   gap ${pct(a.boundaryF1 - b.boundaryF1)}`);
	console.log(`  reading τ    first ${a.kendallTau.toFixed(3)}   blank ${b.kendallTau.toFixed(3)}`);
}

/**
 * TRACE 6.0 · `--lint`: candidates for review where a gold page seems to miss a
 * SPEC rule (src/eval/lint.ts). On the validation set only the counts.
 */
async function lint(goldDir: string, pdfDir: string, cache: string): Promise<void> {
	const gold = readdirSync(goldDir).filter(f => f.endsWith('.gold.json')).sort().map(f => JSON.parse(readFileSync(join(goldDir, f), 'utf8')) as GoldPage);
	const counts: Record<string, number> = {};
	const pages = new Set<string>();
	for (const doc of [...new Set(gold.map(g => g.doc))]) {
		const spans = await readSpans(join(pdfDir, `${doc}.pdf`), join(cache, 'spans'));
		for (const g of gold.filter(x => x.doc === doc)) {
			const runs = spans.pages[g.page - 1]?.items ?? [];
			for (const f of lintGoldPage(g, runs)) {
				counts[f.kind] = (counts[f.kind] ?? 0) + 1;
				pages.add(`${doc}:${g.page}`);
				if (!BLIND) console.log(`${doc} p${g.page}  ${f.kind}: ${f.text.slice(0, 70)}`);
			}
		}
	}
	console.log(`lint: ${pages.size} of ${gold.length} pages to review ${JSON.stringify(counts)}`);
	if (!BLIND) console.log(`pages: ${[...pages].join(' ')}`);
	// A manifest the annotation tool opens with --manifest <file> --set review. Written, not printed,
	// so the validation set's pages can be listed for the annotator without anyone else seeing them.
	const listTo = arg('list-to');
	if (listTo) {
		const byDoc = new Map<string, number[]>();
		for (const k of pages) {
			const [doc, page] = k.split(':');
			byDoc.set(doc!, [...(byDoc.get(doc!) ?? []), Number(page)]);
		}
		writeFileSync(listTo, JSON.stringify({ schema: 'pm-sample/1', name: 'lint-review', review: [...byDoc].map(([doc, p]) => ({ doc, pages: p.sort((x, y) => x - y) })) }, null, 1));
		console.log(`review list: ${listTo} (annotate --manifest ${listTo} --set review)`);
	}
}

async function main(): Promise<void> {
	const pdfDir = arg('pdfs'), cache = arg('cache');
	if (!pdfDir || !cache) {
		console.error('usage: see the header of scripts/eval/eval.ts');
		process.exit(2);
	}
	const spec = arg('prelabel');
	if (spec) return prelabel(spec, pdfDir, cache, arg('out') ?? '.');
	const goldDir = arg('gold');
	if (!goldDir) {
		console.error('--gold <dir> or --prelabel <doc>:<pages>');
		process.exit(2);
	}
	if (process.argv.includes('--lint')) return lint(goldDir, pdfDir, cache);
	const retest = arg('agree');
	if (retest) return agree(goldDir, retest, pdfDir, cache);
	await evaluate(goldDir, pdfDir, cache);
}

main().catch(e => {
	console.error(e instanceof Error ? e.message : e);
	process.exit(1);
});
