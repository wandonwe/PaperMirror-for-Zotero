/**
 * 真实文献语料对比 (5.0 结构层重构的安全网)。
 *
 *   node scripts/corpus/corpus.mjs --pdfs <dir> --out <dir> [--compare <dir>] [--doc <name>]
 *
 * 1. 用 pdfjs-dist 读每份 PDF 的全部页文本,条目 → 矩形用插件自己的
 *    `textContentItemRect`(与 getTextContentItems 同映射,含旋转)。结果缓存在
 *    <out>/spans/,重跑不再解析 PDF。
 * 2. 按文档顺序对每页跑 `structureSpanPage`(插件里用的就是这一个纯函数),
 *    跨页上下文由 `contextFor` 提供 —— 与插件的取法保持一致。
 * 3. 每页的结构指纹写到 <out>/fp/<doc>.json;给了 --compare 就逐页与基线比对,
 *    打印哪些页的块变了、变成什么。
 * 4. 5.5: 每页的文本守恒(哪些 span 没有块认领、哪些被多个块认领)和 IR 校验违例
 *    写到 <out>/conservation/<doc>.json —— 只有 span 序号和计数,不含原文。
 *
 * 与插件的已知差异:没有图片障碍物和图例线段(要页面图像)。边框网格默认也不算;
 * 加 --edges 时按算子列表取线段、算网格(5.0 第 5 步:推荐表、带框表格),缓存在
 * <out>/edges/。所以它比较的是**同一输入下两版代码的差异**,不是逐像素复刻真机。
 *
 * 5. TRACE P1.7: --bench [--passes 5] [--seed 1] 只测速度:先冷跑一遍(每页第一次),
 *    再预热一遍,然后按固定种子打乱全部页面的顺序跑若干遍,取每页各遍的中位数,按页面 run 数
 *    分桶给出 p50/p90/p99/最大值,写到 <out>/bench.json。结构输出不比对。
 *
 * 论文 PDF 有版权:语料目录和输出都放在仓库外,不提交。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSampledDocumentStyle, documentStyleSample } from '../../src/reader/documentStyle';
import { auditConservation, auditSpanIds } from '../../src/reader/conservationAudit';
import { validatePageIR } from '../../src/ir/documentIR';
import { pageJobs, readEdges, readImages, readSpans, structureDocument, type DocSpans } from './docPipeline';
import { makeRefinerSet } from '../../src/reader/refine/registry';
import { docSupport } from '../../src/eval/governance';
import { nullRefiner } from '../../src/reader/refine/nullRefiner';
import { tableSpillRefiner } from '../../src/reader/refine/tableSpill';
import { rotatedTableRefiner } from '../../src/reader/refine/rotatedTable';
import { figureLabelRefiner } from '../../src/reader/refine/figureLabels';
import { vectorFigureRefiner } from '../../src/reader/refine/vectorFigures';

const EDGES = process.argv.includes('--edges');
/** TRACE B1: image rectangles as obstacles, as the plugin has them (cached in <out>/images/). */
const IMAGES = process.argv.includes('--images');
/** `paras`: source paragraphs kept apart inside the block ("\n\n"), when more than one — the text alone is whitespace-folded. */
interface BlockPrint { id: string; mode: string; ref: boolean; text: string; paras?: number; type?: string }
interface PagePrint { page: number; blocks: BlockPrint[] }
/** TRACE P3: --refine shadow|on runs the built-in refiners (C4: the null refiner). */
const REFINE = (['shadow', 'on'] as const).find(m => process.argv.includes('--refine') && process.argv[process.argv.indexOf('--refine') + 1] === m);
const refineTally = new Map<string, number>();
const REFINERS = makeRefinerSet(REFINE ?
	[
		{ refiner: nullRefiner, enabled: true },
		{ refiner: tableSpillRefiner, enabled: process.argv.includes('--enable-table-spill') },
		{ refiner: rotatedTableRefiner, enabled: process.argv.includes('--enable-rotated-table') },
		{ refiner: figureLabelRefiner, enabled: process.argv.includes('--enable-figure-labels') },
		{ refiner: vectorFigureRefiner, enabled: process.argv.includes('--enable-vector-figures') }
	] :
	[]);
const paragraphCount = (text: string): number => text.split(/\n\s*\n/).filter(x => x.trim()).length;
/** 5.5: per-page text conservation and IR violations (indices and counts only). */
interface PageConservation {
	page: number;
	spans: number;
	unowned: number[];
	multiplyOwned: number[];
	unownedChars: number;
	ir: string[];
	/** TRACE P1.6: the same audit by span provenance. */
	byId?: { unowned: number[]; multiplyOwned: number[]; blocksWithoutIds: number; dropped: Record<string, number>; unexplained: number[] };
}
/** 5.5: per-page structure confidence and block geometry (no text) for review overlays. */
interface PageConfidence {
	page: number;
	level: string;
	points: number;
	signals: Record<string, number>;
	/** TRACE C1: the failure types the evidence points at. */
	faults: string[];
	suspects: string[];
	stats: Record<string, number>;
	boxes: { id: string; type: string; mode: string; ref: boolean; box: [number, number, number, number]; chars: number; paras: number; newlines: number }[];
}

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}

function printDoc(spans: DocSpans, confidence: PageConfidence[] = []): { prints: PagePrint[]; conservation: PageConservation[] } {
	const prints: PagePrint[] = [];
	const conservation: PageConservation[] = [];
	structureDocument(spans, (extracted, pageIndex, result) => {
		for (const d of result.refine ?? []) refineTally.set(`${d.refiner}:${d.outcome}`, (refineTally.get(`${d.refiner}:${d.outcome}`) ?? 0) + 1);
		conservation.push({
			page: pageIndex + 1,
			...auditConservation(extracted, result.blocks),
			byId: (({ unowned, multiplyOwned, blocksWithoutIds }) => {
				const reason = new Map(result.drops.map(d => [d.sid, d.reason]));
				const dropped: Record<string, number> = {};
				for (const i of unowned) {
					const r = reason.get(i);
					if (r) dropped[r] = (dropped[r] ?? 0) + 1;
				}
				return { unowned, multiplyOwned, blocksWithoutIds, dropped, unexplained: unowned.filter(i => !reason.has(i)) };
			})(auditSpanIds(extracted, result.blocks)),
			ir: validatePageIR({ pageIndex, blocks: result.blocks }).map(v => `${v.invariant}${v.blockId ? ':' + v.blockId : ''}`)
		});
		const c = result.confidence;
		confidence.push({
			page: pageIndex + 1,
			level: c.level,
			points: c.points,
			signals: c.signals as Record<string, number>,
			faults: c.faults,
			suspects: c.suspects,
			stats: c.stats,
			boxes: result.blocks.filter(b => b.boundingBox).map(b => ({
				id: b.id,
				type: b.type,
				mode: b.translationMode ?? 'translate',
				ref: !!b.isReference,
				box: [b.boundingBox!.x, b.boundingBox!.y, b.boundingBox!.width, b.boundingBox!.height],
				chars: b.sourceText.length,
				paras: b.sourceText.split(/\n\s*\n/).filter(x => x.trim()).length,
				newlines: (b.sourceText.match(/\n/g) ?? []).length
			}))
		});
		prints.push({
			page: pageIndex + 1,
			blocks: result.blocks.map(b => ({
				id: b.id,
				mode: b.translationMode ?? 'translate',
				ref: !!b.isReference,
				type: b.type,
				text: b.sourceText.replace(/\s+/g, ' ').trim(),
				...(paragraphCount(b.sourceText) > 1 ? { paras: paragraphCount(b.sourceText) } : {})
			}))
		});
	}, { refine: REFINE, refiners: REFINERS });
	return { prints, conservation };
}

function conservationTotals(pages: readonly PageConservation[]): { spans: number; unowned: number; multiplyOwned: number; unownedChars: number; irPages: number } {
	return {
		spans: pages.reduce((n, p) => n + p.spans, 0),
		unowned: pages.reduce((n, p) => n + p.unowned.length, 0),
		multiplyOwned: pages.reduce((n, p) => n + p.multiplyOwned.length, 0),
		unownedChars: pages.reduce((n, p) => n + p.unownedChars, 0),
		irPages: pages.filter(p => p.ir.length).length
	};
}

function label(b: BlockPrint): string {
	return `${b.mode === 'preserve' ? 'P' : 'T'}${b.ref ? 'R' : ' '} ${b.type ?? ''} ${JSON.stringify(b.text.length > 110 ? b.text.slice(0, 107) + '…' : b.text)}`;
}

/** 按文本做最长公共子序列,列出删除 / 新增的块。 */
function diffBlocks(a: BlockPrint[], b: BlockPrint[]): string[] {
	const key = (x: BlockPrint) => `${x.mode}|${x.ref}|${x.type ?? ''}|${x.paras ?? 1}|${x.text}`;
	const n = a.length, m = b.length;
	const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
		dp[i]![j] = key(a[i]!) === key(b[j]!) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
	const out: string[] = [];
	let i = 0, j = 0;
	while (i < n || j < m) {
		if (i < n && j < m && key(a[i]!) === key(b[j]!)) { i++; j++; continue; }
		if (j < m && (i >= n || dp[i]![j + 1]! >= dp[i + 1]![j]!)) out.push(`  + ${label(b[j++]!)}`);
		else out.push(`  - ${label(a[i++]!)}`);
	}
	return out;
}

/** TRACE P1.7: page timings, cold and warm, in a seeded random order. */
async function bench(pdfDir: string, outDir: string, only: string | undefined): Promise<void> {
	const passes = Number(arg('passes') ?? 5), seed = Number(arg('seed') ?? 1);
	mkdirSync(join(outDir, 'spans'), { recursive: true });
	mkdirSync(join(outDir, 'edges'), { recursive: true });
	const pdfs = readdirSync(pdfDir).filter(f => /\.pdf$/i.test(f) && (!only || f.replace(/\.pdf$/i, '') === only)).sort();
	const jobs: ReturnType<typeof pageJobs> = [];
	for (const file of pdfs) {
		const spans = await readSpans(join(pdfDir, file), join(outDir, 'spans'));
		spans.edges = await readEdges(join(pdfDir, file), join(outDir, 'edges'));
		if (IMAGES) {
			mkdirSync(join(outDir, 'images'), { recursive: true });
			spans.images = await readImages(join(pdfDir, file), join(outDir, 'images'));
		}
		jobs.push(...pageJobs(spans));
	}
	let s = seed >>> 0;
	const random = () => {
		s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
		return s / 2 ** 32;
	};
	const shuffled = () => {
		const a = [...jobs];
		for (let i = a.length - 1; i > 0; i--) {
			const j = Math.floor(random() * (i + 1));
			[a[i], a[j]] = [a[j]!, a[i]!];
		}
		return a;
	};
	const q = (xs: number[], p: number) => {
		const a = [...xs].sort((x, y) => x - y);
		return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))]! : 0;
	};
	const time = (list: typeof jobs) => new Map(list.map(j => {
		const t = performance.now();
		j.run();
		return [j, performance.now() - t] as const;
	}));
	const coldTimes = time(shuffled());
	const cold = jobs.map(j => ({ runs: j.runs, ms: coldTimes.get(j)! }));
	time(shuffled());
	// Each page's median over the warm passes: one slow pass (GC, a noisy neighbour) does not move the quantiles.
	const timed = Array.from({ length: passes }, () => time(shuffled()));
	const warm = jobs.map(j => ({ runs: j.runs, ms: q(timed.map(t => t.get(j)!), 0.5) }));
	const stats = (xs: number[]) => ({ pages: xs.length, p50: +q(xs, 0.5).toFixed(2), p90: +q(xs, 0.9).toFixed(2), p99: +q(xs, 0.99).toFixed(2), max: +Math.max(0, ...xs).toFixed(2) });
	const buckets: [string, (n: number) => boolean][] = [['<200 runs', n => n < 200], ['200–499', n => n >= 200 && n < 500], ['500–999', n => n >= 500 && n < 1000], ['≥1000', n => n >= 1000]];
	const result = {
		node: process.version,
		pages: jobs.length,
		passes,
		seed,
		cold: stats(cold.map(x => x.ms)),
		warm: stats(warm.map(x => x.ms)),
		buckets: Object.fromEntries(buckets.map(([name, f]) => [name, stats(warm.filter(x => f(x.runs)).map(x => x.ms))]))
	};
	writeFileSync(join(outDir, 'bench.json'), JSON.stringify(result, null, 1));
	console.log(`${jobs.length} pages, ${passes} warm passes (per-page median), seed ${seed}, node ${process.version}`);
	console.log(`  cold: p50 ${result.cold.p50} ms, p90 ${result.cold.p90}, p99 ${result.cold.p99}, max ${result.cold.max}`);
	console.log(`  warm: p50 ${result.warm.p50} ms, p90 ${result.warm.p90}, p99 ${result.warm.p99}, max ${result.warm.max}`);
	for (const [name, st] of Object.entries(result.buckets)) console.log(`  ${name.padEnd(10)} ${String(st.pages).padStart(5)} pages: p50 ${st.p50}, p90 ${st.p90}, p99 ${st.p99}, max ${st.max}`);
}

async function main(): Promise<void> {
	const pdfDir = arg('pdfs'), outDir = arg('out'), compareDir = arg('compare'), only = arg('doc');
	if (pdfDir && outDir && process.argv.includes('--bench')) return bench(pdfDir, outDir, only);
	if (!pdfDir || !outDir) {
		console.error('usage: node scripts/corpus/corpus.mjs --pdfs <dir> --out <dir> [--compare <dir>] [--doc <name>]');
		process.exit(2);
	}
	mkdirSync(join(outDir, 'spans'), { recursive: true });
	mkdirSync(join(outDir, 'fp'), { recursive: true });
	mkdirSync(join(outDir, 'conservation'), { recursive: true });
	mkdirSync(join(outDir, 'confidence'), { recursive: true });
	const levels: Record<string, number> = { high: 0, medium: 0, low: 0 };
	const pdfs = readdirSync(pdfDir).filter(f => /\.pdf$/i.test(f) && (!only || f.replace(/\.pdf$/i, '') === only)).sort();
	let changedPages = 0, totalPages = 0;
	const changedByDoc = new Map<string, number>();
	const summary: string[] = [];
	const allConservation: PageConservation[] = [];
	const baseConservation: PageConservation[] = [];
	for (const file of pdfs) {
		const spans = await readSpans(join(pdfDir, file), join(outDir, 'spans'));
		if (EDGES) {
			mkdirSync(join(outDir, 'edges'), { recursive: true });
			spans.edges = await readEdges(join(pdfDir, file), join(outDir, 'edges'));
		}
		if (IMAGES) {
			mkdirSync(join(outDir, 'images'), { recursive: true });
			spans.images = await readImages(join(pdfDir, file), join(outDir, 'images'));
		}
		const confidence: PageConfidence[] = [];
		const { prints, conservation } = printDoc(spans, confidence);
		allConservation.push(...conservation);
		writeFileSync(join(outDir, 'conservation', `${spans.doc}.json`), JSON.stringify(conservation));
		const ct = conservationTotals(conservation);
		writeFileSync(join(outDir, 'confidence', `${spans.doc}.json`), JSON.stringify(confidence));
		for (const c of confidence) levels[c.level] = (levels[c.level] ?? 0) + 1;
		const sampleIdx = documentStyleSample(spans.pages.length);
		const st = buildSampledDocumentStyle(sampleIdx, sampleIdx.map(i => spans.pages[i]!), spans.pages.length);
		summary.push(`${spans.doc}: body ${st.bodyFontSize}pt, gutters [${st.columnGutters.join(',')}], indent ${st.paragraphIndent}pt, furniture ${st.furniture.length}, references ${st.referenceRanges.map(([a, b]) => `p${a + 1}–p${b + 1}`).join(', ') || 'none'} of ${st.pageCount}`);
		summary.push(`${spans.doc}: ${ct.spans} spans, ${ct.unowned} unowned (${ct.unownedChars} chars), ${ct.multiplyOwned} multiply owned, ${ct.irPages} pages with IR violations`);
		writeFileSync(join(outDir, 'fp', `${spans.doc}.json`), JSON.stringify(prints, null, 1));
		totalPages += prints.length;
		if (!compareDir) continue;
		const baseConservationPath = join(compareDir, 'conservation', `${spans.doc}.json`);
		if (existsSync(baseConservationPath)) baseConservation.push(...JSON.parse(readFileSync(baseConservationPath, 'utf8')) as PageConservation[]);
		const basePath = join(compareDir, 'fp', `${spans.doc}.json`);
		if (!existsSync(basePath)) { summary.push(`${spans.doc}: no baseline`); continue; }
		const base = JSON.parse(readFileSync(basePath, 'utf8')) as PagePrint[];
		let docChanged = 0;
		for (const p of prints) {
			const lines = diffBlocks(base.find(x => x.page === p.page)?.blocks ?? [], p.blocks);
			if (!lines.length) continue;
			docChanged++;
			console.log(`\n=== ${spans.doc} p${p.page}`);
			for (const l of lines) console.log(l);
		}
		changedPages += docChanged;
		changedByDoc.set(spans.doc, docChanged);
		summary.push(`${spans.doc}: ${docChanged}/${prints.length} pages changed`);
	}
	console.log(`\n${pdfs.length} documents, ${totalPages} pages${compareDir ? `, ${changedPages} changed` : ''}`);
	// TRACE 6.0 (A3): a rule change should act on several papers, not one (SPEC.md §8).
	if (compareDir) console.log(docSupport(changedByDoc).line);
	if (REFINE) console.log(`refine (${REFINE}): ${[...refineTally].map(([k, n]) => `${k} ${n}`).join(', ')}`);
	const t = conservationTotals(allConservation);
	console.log(`conservation: ${t.spans} spans, ${t.unowned} unowned (${t.unownedChars} chars), ${t.multiplyOwned} multiply owned, ${t.irPages} pages with IR violations`);
	const byId = allConservation.reduce((a, p) => ({
		unowned: a.unowned + (p.byId?.unowned.length ?? 0),
		multiplyOwned: a.multiplyOwned + (p.byId?.multiplyOwned.length ?? 0),
		blocksWithoutIds: a.blocksWithoutIds + (p.byId?.blocksWithoutIds ?? 0)
	}), { unowned: 0, multiplyOwned: 0, blocksWithoutIds: 0 });
	console.log(`  by span id: ${byId.unowned} unowned, ${byId.multiplyOwned} multiply owned, ${byId.blocksWithoutIds} blocks without ids`);
	const reasons: Record<string, number> = {};
	let unexplained = 0;
	for (const p of allConservation) {
		for (const [r, n] of Object.entries(p.byId?.dropped ?? {})) reasons[r] = (reasons[r] ?? 0) + n;
		unexplained += p.byId?.unexplained.length ?? 0;
	}
	console.log(`  dropped with a reason: ${JSON.stringify(reasons)}; without a reason: ${unexplained}`);
	if (baseConservation.length) {
		const b = conservationTotals(baseConservation);
		console.log(`  baseline:   ${b.spans} spans, ${b.unowned} unowned (${b.unownedChars} chars), ${b.multiplyOwned} multiply owned, ${b.irPages} pages with IR violations`);
	}
	console.log(`structure confidence: high ${levels.high}, medium ${levels.medium}, low ${levels.low}`);
	for (const s of summary) console.log('  ' + s);
}

void main();
