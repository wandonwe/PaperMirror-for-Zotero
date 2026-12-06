/**
 * 一页 span → 最终结构块的**唯一纯函数入口** (5.0 结构层重构第 0 步)。
 *
 * 此前这四步(建块 → 阅读序 → 表格结构化 → 区域合并)写在 TextExtractor 的
 * 私有方法里,只能在 Zotero 里跑。抽成纯函数后,插件与离线语料工具
 * (`scripts/corpus/`)跑的是**同一份代码**:重构结构层时,每改一步都能拿本机
 * 全部真实文献逐页比对,而不是只靠 42 个快照和逐篇真机。
 *
 * 不碰 DOM、不碰 Zotero;所有跨页 / 跨文档的事实都从 `context` 传入。
 */
import type { SourceBlock } from '../types/models';
import type { FurnitureLine } from './documentStyle';
import { assignPageRegions, finalizePageRegions } from './pageRegions';
import { orderBlocksForReading } from './readingOrder';
import { buildBlocksFromSpans, type SpanItem } from './spanBlockBuilder';
import { structureTableCells } from './tableStructure';
import type { BorderGrid } from './tableBorders';
import { hasOrigin, normalizeItems, shiftBlock, shiftGrid, shiftRect, type Origin } from './pageOrigin';

import { observeBreakDecisions, type BreakDecision } from './paragraphHeuristics';
import { assessPageStructure, type StructureConfidence } from './structureConfidence';
import { assignSpanIds, observeDrops, type DropRecord } from './spanProvenance';
import { NO_REFINERS, runRefiners, type RefinerSet } from './refine/registry';
import type { RefineDiagnostic, RefineMode } from './refine/types';
type Rect = [number, number, number, number];

/** Characters of the dropped runs, by drop reason. */
function droppedChars(items: readonly SpanItem[], drops: readonly DropRecord[]): Partial<Record<string, number>> {
	const bySid = new Map<number, SpanItem>();
	for (const it of items) if (it.sid !== undefined) bySid.set(it.sid, it);
	const out: Partial<Record<string, number>> = {};
	for (const d of drops) out[d.reason] = (out[d.reason] ?? 0) + (bySid.get(d.sid)?.text.replace(/\s+/g, '').length ?? 0);
	return out;
}

export interface SpanPage {
	items: SpanItem[];
	pageWidth: number;
	pageHeight: number;
	/**
	 * 5.2: the crop box origin [view[0], view[1]] when it is not (0, 0). Items,
	 * obstacles, grids and legend segments are in user space; `knownGutters` and
	 * `furniture` come from a document style built on normalised pages
	 * (normalizeItems). The returned blocks are in user space again.
	 */
	origin?: Origin;
}

/** 一页之外、结构识别需要知道的事实。 */
export interface PageContext {
	pageIndex: number;
	includeReferences: boolean;
	/** 本页之前是否已进入参考文献(全篇样式给出时与翻页顺序无关)。 */
	referencesAlreadyStarted: boolean;
	/** 文档级正文字号;0 表示未知。 */
	bodyFontSize: number;
	/** 全篇样式给出的栏沟 x(没有则空)。 */
	knownGutters?: number[];
	/** 5.5: whether the document style was ready for this page (confidence only; never affects the blocks). */
	styleReady?: boolean;
	/** 全篇样式:本页是否开始一段参考文献(未知则不填)。 */
	referencesStartHere?: boolean;
	/** 全篇样式:实测的段首缩进(pt,0/不填 = 未知)。 */
	paragraphIndent?: number;
	/** 全篇样式:页面固定元素(页眉页脚、侧栏导航)。 */
	furniture?: readonly FurnitureLine[];
	/** 不翻译的原文(用户设置),表格结构化用。 */
	noTranslate?: string[];
	obstacles?: Rect[];
	grid?: BorderGrid | null;
	grids?: BorderGrid[];
	legendSegmentsPdf?: Parameters<typeof buildBlocksFromSpans>[1]['legendSegmentsPdf'];
	/** TRACE P3: how the refiners run — off (default), shadow (diagnostics only) or on. */
	refine?: RefineMode;
	/** TRACE 6.0 (B2): the caller's refiners; none when absent. */
	refiners?: RefinerSet;
}

export interface PageStructure {
	blocks: SourceBlock[];
	/** 建块阶段(合并之前)的碎片数 —— 分组指标用。 */
	sourceBlockCount: number;
	/** 本页是否进入了参考文献。 */
	referencesStarted: boolean;
	/** 5.5: how sure the rules are about this page (shadow only — the blocks are unaffected). */
	confidence: StructureConfidence;
	/** TRACE P1.6: runs deliberately left out, with the reason (first reason per run). */
	drops: DropRecord[];
	/** TRACE P3: what each refiner did on this page (only when refine is not off). */
	refine?: RefineDiagnostic[];
}

export function structureSpanPage(page: SpanPage, context: PageContext): PageStructure {
	// TRACE P1.6: every run carries its index, so blocks can say which runs they hold.
	page = { ...page, items: assignSpanIds(page.items) };
	const origin = page.origin;
	if (hasOrigin(origin)) {
		const [ox, oy] = origin;
		const result = structureSpanPage(
			{ items: normalizeItems(page.items, origin), pageWidth: page.pageWidth, pageHeight: page.pageHeight },
			{
				...context,
				obstacles: context.obstacles?.map(r => shiftRect(r, -ox, -oy)),
				grid: context.grid ? shiftGrid(context.grid, -ox, -oy) : context.grid,
				grids: context.grids?.map(g => shiftGrid(g, -ox, -oy)),
				legendSegmentsPdf: context.legendSegmentsPdf?.map(r => shiftRect(r, -ox, -oy))
			}
		);
		return { ...result, blocks: result.blocks.map(b => shiftBlock(b, ox, oy)) };
	}
	const obstacles = context.obstacles ?? [];
	const breaks: BreakDecision[] = [];
	const drops: DropRecord[] = [];
	const seen = new Set<number>();
	const built = observeDrops(d => {
		if (!seen.has(d.sid)) {
			seen.add(d.sid);
			drops.push(d);
		}
	}, () => observeBreakDecisions(d => breaks.push(d), () => structurePage(page, context, obstacles)));
	const confidence = assessPageStructure({
		blocks: built.blocks,
		breaks,
		pageWidth: page.pageWidth,
		bodyFontSize: context.bodyFontSize,
		knownGutters: context.knownGutters,
		styleReady: context.styleReady ?? context.knownGutters !== undefined,
		imageRectsPdf: obstacles,
		droppedChars: droppedChars(page.items, drops)
	});
	const mode = context.refine ?? 'off';
	if (mode === 'off') return { ...built, confidence, drops };
	const refined = runRefiners(
		{
			pageIndex: context.pageIndex,
			pageWidth: page.pageWidth,
			pageHeight: page.pageHeight,
			runs: page.items.map((it, i) => ({
				sid: it.sid ?? i,
				text: it.text,
				rect: it.rect as [number, number, number, number],
				fontSize: it.fontSize,
				...(it.bold ? { bold: true } : {})
			})),
			blocks: built.blocks,
			confidence,
			drops,
			...(context.legendSegmentsPdf?.length ? { segments: context.legendSegmentsPdf as Rect[] } : {})
		},
		mode,
		context.refiners ?? NO_REFINERS
	);
	// TRACE 6.0 (B1, external review 1.2): regions were assigned before the
	// refiners ran, so a block a refiner made (body text restored from a spilled
	// table column) had none — and sentence continuity only links body blocks
	// that own a body column when the page has any. Blocks that already have a
	// region keep it; only the new ones are assigned, by the same rule.
	const changed = refined.blocks !== built.blocks && refined.blocks.some(b => !b.sourceRegion);
	const blocks = changed ? assignPageRegions(refined.blocks, page.pageHeight) : refined.blocks;
	return { ...built, blocks, confidence, drops, refine: refined.diagnostics };
}

function structurePage(page: SpanPage, context: PageContext, obstacles: Rect[]): Omit<PageStructure, 'confidence' | 'drops'> {
	const result = buildBlocksFromSpans(page.items, {
		pageIndex: context.pageIndex,
		pageHeight: page.pageHeight,
		pageWidth: page.pageWidth,
		includeReferences: context.includeReferences,
		referencesAlreadyStarted: context.referencesAlreadyStarted,
		knownGutters: context.knownGutters,
		referencesStartHere: context.referencesStartHere,
		paragraphIndent: context.paragraphIndent,
		furniture: context.furniture,
		bodyFontSize: context.bodyFontSize,
		imageRectsPdf: obstacles,
		grid: context.grid ?? null,
		grids: context.grids,
		legendSegmentsPdf: context.legendSegmentsPdf
	});
	const sourceBlockCount = result.blocks.length;
	// Canonical reading order BEFORE coalescing: row-wise streams interleave
	// the columns, and the coalescer only merges adjacent blocks.
	const structured = structureTableCells(
		orderBlocksForReading(result.blocks),
		context.pageIndex,
		context.bodyFontSize || 10,
		context.noTranslate ?? [],
		context.grids ?? context.grid ?? null,
		true,
		page.pageHeight
	);
	return { blocks: finalizePageRegions(structured, page.pageHeight, obstacles), sourceBlockCount, referencesStarted: result.referencesStarted };
}
