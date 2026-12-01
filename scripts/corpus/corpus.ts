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
 * 论文 PDF 有版权:语料目录和输出都放在仓库外,不提交。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { structureSpanPage, type SpanPage } from '../../src/reader/pagePipeline';
import { textContentItemRect } from '../../src/reader/zoteroReaderAdapter';
import { isBoldFontName } from '../../src/reader/paragraphHeuristics';
import { buildSampledDocumentStyle, documentStyleSample, referencesContinueOnto, type DocumentStyle } from '../../src/reader/documentStyle';
import { borderGrid, borderGrids, segmentsFromOperatorList, type BorderGrid, type Segment } from '../../src/reader/tableBorders';
import { normalizeItems } from '../../src/reader/pageOrigin';
import { auditConservation, auditSpanIds } from '../../src/reader/conservationAudit';
import { validatePageIR } from '../../src/ir/documentIR';

interface DocSpans { doc: string; pages: SpanPage[]; edges?: Segment[][]; weights?: 1; origins?: 1 }
const EDGES = process.argv.includes('--edges');
interface BlockPrint { id: string; mode: string; ref: boolean; text: string }
interface PagePrint { page: number; blocks: BlockPrint[] }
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
	suspects: string[];
	stats: Record<string, number>;
	boxes: { id: string; type: string; mode: string; ref: boolean; box: [number, number, number, number]; chars: number; paras: number; newlines: number }[];
}

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}

async function readSpans(pdf: string, cacheDir: string): Promise<DocSpans> {
	const doc = basename(pdf).replace(/\.pdf$/i, '');
	const cache = join(cacheDir, `${doc}.json`);
	if (existsSync(cache)) {
		const cached = JSON.parse(readFileSync(cache, 'utf8')) as DocSpans;
		// 5.1: caches written before font weights were recorded are re-read.
		if (cached.weights && cached.origins) return cached;
	}
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const pdfDoc = await getDocument({ data: new Uint8Array(readFileSync(pdf)), useSystemFonts: true, verbosity: 0 }).promise;
	const pages: SpanPage[] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const page = await pdfDoc.getPage(n);
		const vp = page.getViewport({ scale: 1 });
		const content = await page.getTextContent();
		// 5.1: bold runs, from the embedded font names — the plugin's adapter does the same.
		await page.getOperatorList();
		const bold = new Set<string>();
		for (const id of new Set((content.items as Array<{ fontName?: string }>).map(i => i.fontName).filter(Boolean) as string[])) {
			try { const f = page.commonObjs.get(id) as { name?: string }; if (f?.name && isBoldFontName(f.name)) bold.add(id); } catch { /* not bound */ }
		}
		const items = [];
		for (const raw of content.items as Array<{ str?: string; transform?: number[]; width?: number; fontName?: string }>) {
			if (!raw.str?.trim() || !Array.isArray(raw.transform) || typeof raw.width !== 'number') continue;
			const r = textContentItemRect(raw.transform, raw.width);
			if (r) items.push({ text: raw.str, rect: r.rect, fontSize: r.fontSize, ...(raw.fontName && bold.has(raw.fontName) ? { bold: true } : {}) });
		}
		// 5.2: crop box origin, as the plugin's adapter reports it (view[0], view[1]).
		const [ox, oy] = (page.view ?? [0, 0]) as number[];
		pages.push({ items, pageWidth: vp.width, pageHeight: vp.height, ...(ox || oy ? { origin: [ox!, oy!] as [number, number] } : {}) });
	}
	const out: DocSpans = { doc, pages, weights: 1, origins: 1 };
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

/** 每页的绘图线段(与插件 getPageEdgesPdf 同一套解析),缓存在 <out>/edges/。 */
async function readEdges(pdf: string, cacheDir: string): Promise<Segment[][]> {
	const doc = basename(pdf).replace(/\.pdf$/i, '');
	const cache = join(cacheDir, `${doc}.json`);
	if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8')) as Segment[][];
	const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const pdfDoc = await getDocument({ data: new Uint8Array(readFileSync(pdf)), useSystemFonts: true, verbosity: 0 }).promise;
	const out: Segment[][] = [];
	for (let n = 1; n <= pdfDoc.numPages; n++) {
		const page = await pdfDoc.getPage(n);
		const ops = await page.getOperatorList();
		out.push(segmentsFromOperatorList(ops.fnArray, ops.argsArray, OPS as unknown as Record<string, number>, 20000));
	}
	writeFileSync(cache, JSON.stringify(out));
	return out;
}

/**
 * 跨页上下文 —— 与插件 TextExtractor 的取法一致(改插件时同步改这里)。
 *   legacy: 5.0 重构前 —— 参考文献靠"前面已抽过的页"累积(这里按顺序翻页,
 *           是旧取法的最好情况),正文字号未知。
 *   style:  全篇样式(documentStyle)给出,与翻页顺序无关。
 */
const CONTEXT = arg('context') ?? 'style';
/** 5.2: --no-origin reproduces the pre-5.2 handling of a crop box origin (for comparison). */
const NO_ORIGIN = process.argv.includes('--no-origin');
function contextFor(pageIndex: number, style: DocumentStyle, startedSoFar: boolean) {
	if (CONTEXT === 'legacy') {
		// 正文字号:插件的 prime() 取当前页中位字号,与全篇统计相近 —— 用同一个值,
		// 让对比只反映参考文献范围的变化。
		return { pageIndex, includeReferences: true, referencesAlreadyStarted: startedSoFar, bodyFontSize: style.bodyFontSize };
	}
	return {
		pageIndex,
		includeReferences: true,
		referencesAlreadyStarted: referencesContinueOnto(style, pageIndex),
		bodyFontSize: style.bodyFontSize,
		knownGutters: style.columnGutters,
		referencesStartHere: style.referenceRanges.some(([a]) => a === pageIndex),
		paragraphIndent: style.paragraphIndent,
		furniture: style.furniture
	};
}

function printDoc(spans: DocSpans, confidence: PageConfidence[] = []): { prints: PagePrint[]; conservation: PageConservation[] } {
	// 5.1: the plugin samples long documents; so does the corpus tool.
	const sample = documentStyleSample(spans.pages.length);
	const style = buildSampledDocumentStyle(sample, sample.map(i => spans.pages[i]!).map(p => (NO_ORIGIN ? p : { ...p, items: normalizeItems(p.items, p.origin) })), spans.pages.length);
	const prints: PagePrint[] = [];
	const conservation: PageConservation[] = [];
	let started = false;
	spans.pages.forEach((page, pageIndex) => {
		const segs = spans.edges?.[pageIndex];
		const grids: { grid?: BorderGrid | null; grids?: BorderGrid[] } = segs?.length
			? { grid: borderGrid(segs, { pageHeight: page.pageHeight }), grids: borderGrids(segs, { pageHeight: page.pageHeight }) } : {};
		// Copied first: the audit must see the spans as extracted, whatever the pipeline does to its input.
		const extracted = page.items.map(i => ({ text: i.text, rect: [...i.rect] as [number, number, number, number] }));
		const result = structureSpanPage(NO_ORIGIN ? { ...page, origin: undefined } : page, { ...contextFor(pageIndex, style, started), ...grids });
		started ||= result.referencesStarted;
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
				text: b.sourceText.replace(/\s+/g, ' ').trim()
			}))
		});
	});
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
	return `${b.mode === 'preserve' ? 'P' : 'T'}${b.ref ? 'R' : ' '} ${JSON.stringify(b.text.length > 110 ? b.text.slice(0, 107) + '…' : b.text)}`;
}

/** 按文本做最长公共子序列,列出删除 / 新增的块。 */
function diffBlocks(a: BlockPrint[], b: BlockPrint[]): string[] {
	const key = (x: BlockPrint) => `${x.mode}|${x.ref}|${x.text}`;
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

async function main(): Promise<void> {
	const pdfDir = arg('pdfs'), outDir = arg('out'), compareDir = arg('compare'), only = arg('doc');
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
	const summary: string[] = [];
	const allConservation: PageConservation[] = [];
	const baseConservation: PageConservation[] = [];
	for (const file of pdfs) {
		const spans = await readSpans(join(pdfDir, file), join(outDir, 'spans'));
		if (EDGES) {
			mkdirSync(join(outDir, 'edges'), { recursive: true });
			spans.edges = await readEdges(join(pdfDir, file), join(outDir, 'edges'));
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
		summary.push(`${spans.doc}: ${docChanged}/${prints.length} pages changed`);
	}
	console.log(`\n${pdfs.length} documents, ${totalPages} pages${compareDir ? `, ${changedPages} changed` : ''}`);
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
