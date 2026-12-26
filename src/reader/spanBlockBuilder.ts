import { isFurnitureLine, type FurnitureLine } from './furniture';
import {
	isReferenceTailLine,
	looksLikeBibliographicFragment,
	isIndexLocatorLine,
	looksLikeIndexPage,
	looksLikeReferencePage,
	looksLikeReferenceText,
	startsReferenceEntry,
	startsUnnumberedEntry
} from './referenceDetect';
import { extractPanelTitles } from './panelTitles';
import { removeCollapsedTextCopies } from './collapsedTextCopies';
import { extractTwoColumnTables } from './twoColumnTable';
import { joinSemanticSpans } from './semanticSpans';
import { extractDescriptiveTables } from './descriptiveTable';
import { separateDisplayFormulas } from './displayFormula';
import { captionOwnership } from './captionOwnership';
import { semanticBoundary } from './semanticBoundary';
import { extractAbbreviationTables } from './abbreviationTable';
import { columnOfX, rowOfTop } from './tableBorders';
import { imageCaptionRegions, withinCaption, markImageCaptions } from './imageCaption';
import { isDecorativeTextRule } from './textRules';
import { extractLegendItems } from './legendItems';
/**
 * Build SourceBlocks from positioned text items (the PDF.js text layer).
 *
 * This is the robust extraction path: the text layer is ordinary DOM in the
 * PDF iframe, so it is readable from the plugin sandbox without any Xray /
 * wrapper concerns, and it is exactly the text the user can select with the
 * mouse. It carries no paragraph-break flags, so structure is inferred from
 * geometry.
 *
 * Order of operations matters, and getting it wrong is what produced scrambled
 * text before:
 *
 *   1. rows   — items sharing a baseline, WITHOUT any horizontal constraint
 *   2. gutters— vertical whitespace channels, voted on across all wide rows
 *               (a full-width title covers the gutter, so no single row can
 *               reveal it; the body rows outvote the title)
 *   3. lines  — each row split at the gutters, so a left-column line is never
 *               concatenated with the right-column line beside it
 *   4. paragraphs — merged within a column, with a wrapped-line guard so a
 *               sentence is not cut where the text simply reached the margin
 *
 * Pure module — no DOM, no Zotero APIs.
 */

import type { BlockType, SourceBlock } from '../types/models';
import { detectTableRegions } from './tableGuard';
import type { BorderGrid } from './tableBorders';
import { insideObstacle, obstacleBetween } from './figureBarriers';
import {
	isFooterDate,
	isJournalFurniture,
	isIdentifierLabel,
	classifyContent,
	endsMidSentence,
	isPublisherBoilerplateLine,
	isRunningHeadOrFoot,
	isSectionHeadingName,
	type PreserveReason
} from './metaFilter';
import {
	columnOf,
	detectColumns,
	detectGutters,
	detectGuttersBanded,
	bandedColumnStamp,
	dominantFontSize,
	replacementFontSize,
	joinFragments,
	joinLines,
	hasLeaderDots,
	startsContinuation,
	linesShareColumn,
	looksLikeListStart,
	looksLikeListBlock,
	isOrderedListStart,
	isSectionNumberHeading,
	planMerges,
	reachesRightMargin,
	shouldBreak,
	type BandedGutter,
	type ColumnBand,
	type Rect
} from './paragraphHeuristics';

// 5.4: span types live in spanTypes.ts (the extractor modules import them without importing this builder).
import type { SpanItem, SpanLine } from './spanTypes';
import { keptAfter, lineSpanIds, noteDropped, withSpanIds } from './spanProvenance';
export type { SpanItem, SpanLine } from './spanTypes';

// 字间空格标题 (2.7.2, 审核 C-2): jacc2020-p15 "R E F E R E N C E S" 排成字距体,
// 原正则不认,整段三栏参考文献被当正文切碎翻译。
/** A References heading anywhere in the raw page text, letter-spaced or not (5.0). */
const REFERENCES_HEADING_HINT =
	/(?:^|\s)(?:R\s?E\s?F\s?E\s?R\s?E\s?N\s?C\s?E\s?S|References|Bibliography|Literature\s+Cited|参考文献|參考文獻|引用文献)(?=\s|$)/;
const HAS_EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/;
const REFERENCES_HEADINGS = /^(r\s*e\s*f\s*e\s*r\s*e\s*n\s*c\s*e\s*s|bibliography|literature\s+cited|参考文献|參考文獻|引用文献)\s*$/i;

/**
 * Fallback column split when there are too few rows for the gutter vote: any
 * horizontal gap this large inside one baseline is a column boundary, not a
 * word space (an inter-word space never exceeds ~1em, even when justified).
 */
function columnGapThreshold(fontSize: number): number {
	// 1.6em (was 2.5em): standard journal gutters are 18-24pt while 10pt text
	// made the old threshold 25pt — left/right columns sharing a baseline were
	// concatenated. A justified inter-word space stays under ~1.3em, so 1.6em
	// still never splits inside a sentence.
	//
	// 下限 12 → 8 (2.5.6, jacc-ccta2020-p1 实证): 该页脚注是 **6pt**,页边那条
	// 音频摘要小栏(x 24–99)与正文脚注(x 110–)之间只有 11pt —— 1.6em 本该
	// 是 9.6pt、足以切开,却被 12 的下限抬过了头,于是那一行两栏文字焊成一句:
	// 「Listen to this manuscript's Michael A. Wiener Cardiovascular Institute…」。
	// 下限只对 7.5pt 以下的小字生效,而 1.6em 对 6pt 字仍远超任何两端对齐能
	// 拉出的词距(约 0.6em),不会在句子中间误切。
	return Math.max(fontSize * 1.6, 8);
}

/** A page-wide gutter without a matching vertical channel is weak evidence.
 * Slack admits real line overhangs, not ordinary word gaps inside the same line. */
export function crossesLineGutter(previousRight: number, nextLeft: number, gutter: Pick<BandedGutter, 'x' | 'top'>, slack: number, fontSize: number): boolean {
	const gap = nextLeft - previousRight;
	// The voted x is rounded to whole points: a column whose left edge sits at
	// 216.8 under a gutter voted at 217 is still right of it (校验 r23, 2845 p9:
	// the middle column of a three-column reference list welded to the left one
	// on every row that starts an entry).
	return previousRight <= gutter.x + slack && (nextLeft >= gutter.x || nextLeft >= gutter.x - 1 && gap >= fontSize * 0.25)
		&& (Number.isFinite(gutter.top) || previousRight <= gutter.x || gap >= fontSize * 0.25);
}

/** 5.0 版面模型: the row lies where most of the channel's cells hold (or the channel has no core recorded). */
function inChannelCore(g: BandedGutter, rowMid: number): boolean {
	return g.coreTop === undefined || g.coreBottom === undefined || (rowMid <= g.coreTop + 2 && rowMid >= g.coreBottom - 2);
}

function union(a: Rect, b: Rect): Rect {
	return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

function rectOf(items: SpanItem[]): Rect {
	let rect: Rect = [...items[0]!.rect] as Rect;
	for (const item of items) {
		rect = union(rect, item.rect);
	}
	return rect;
}

/**
 * 字号跳变判据 (2.5.4)。
 *
 * 原判据是 `> 0.2`,而 sizeOf 把字号按半点分桶 —— 10pt 正文接 12pt 小节标题
 * 算出来**恰好是 0.2,不大于**,于是期刊排版里最常见的一档标题级差从来断不开
 * 段。chen2023-p3 的 "Results" 就这样被焊在「…(version 4.1.1;www.R-project.org).」
 * 尾巴上,整节结构在译文页上消失。改成 `>=` 让这一档落进来;更小的级差
 * (10→11 = 0.1)仍然不算跳变,以免正文里的字号抖动把段落切碎。
 */
const FONT_JUMP_RATIO = 0.2;

function sizeOf(items: SpanItem[]): number {
	// Dominant by CHARACTER COUNT, not by span count: one superscript must not
	// inflate the whole line, and neither must a drop cap. A drop-cap line has
	// exactly two spans — "A" (25pt) + "cute coronary …" (10pt) — and a
	// span-count vote TIES, where the ties-go-larger rule (meant for
	// subscripts) crowned the drop cap: the welded line became a fake 25pt
	// mid-column "title". One char of 25pt vs fifty chars of 10pt is not a tie.
	const counts = new Map<number, number>();
	for (const i of items) {
		const s = i.fontSize ?? (i.rect[3] - i.rect[1]);
		if (!(Number.isFinite(s) && s > 0)) {
			continue;
		}
		const bucket = Math.round(s * 2) / 2;
		counts.set(bucket, (counts.get(bucket) ?? 0) + Math.max(1, i.text.trim().length));
	}
	let best = 0;
	let bestCount = -1;
	for (const [bucket, count] of counts) {
		if (count > bestCount || (count === bestCount && bucket > best)) {
			best = bucket;
			bestCount = count;
		}
	}
	return best || 10;
}

/** Some PDFs draw dotted section rules as text. They have no linguistic
 * content: including their full-width rect in prose welds neighbouring label
 * and value columns, and their dots then enter the translated paragraph.
 * Leave the original drawing intact, but exclude only independent, long dot
 * rows from text extraction. Inline ellipses, leaders with labels/page numbers,
 * short punctuation, and table rows of missing-value dashes remain content. */
export function removeDecorativeTextRules(items: SpanItem[]): SpanItem[] {
	const rules = new Set(decorativeTextRows(items).flat());
	return rules.size ? keptAfter(items, items.filter(i => !rules.has(i)), 'decorative-rule') : items;
}

function decorativeTextRows(items: SpanItem[]): SpanItem[][] {
	return groupIntoRows(items).filter(row => isDecorativeTextRule(row.map(i => i.text).join(''), rectOf(row), sizeOf(row)));
}

/** Step 1: items sharing a baseline band, left to right. No x constraint. */
/** 同基线的 run 成行 —— 导出仅为可测性 (2.4.9): 白槽投票在这一层做,
 * 切分后的 SpanLine 已经看不到「一行横跨两栏」,拿它做探针必然测不出东西。 */
/**
 * 该行是否由一个「下沉首字」领起 —— 行内最高的 item 只有 1–2 个字符,
 * 绝对高度 ≥ 18pt,且比来客高出 1.8 倍以上。
 */
function hasDropCapLead(row: { items: SpanItem[]; top: number; bottom: number }, incomingHeight: number): boolean {
	let lead: SpanItem | undefined;
	let leadHeight = 0;
	for (const it of row.items) {
		const h = it.rect[3] - it.rect[1];
		if (h > leadHeight) {
			leadHeight = h;
			lead = it;
		}
	}
	if (!lead) {
		return false;
	}
	return lead.text.trim().length <= 2 && leadHeight >= 18 && leadHeight >= incomingHeight * 1.8;
}

/** 一个 run 的字号 —— 缺字号时退回盒高。 */
function fontSizeOf(item: SpanItem): number {
	const s = item.fontSize ?? (item.rect[3] - item.rect[1]);
	return Number.isFinite(s) && s > 0 ? s : 0;
}

/** 行的代表字号 = 行内最大的那个,用来认出比它明显小的上下标。 */
function rowFontSize(row: { items: SpanItem[] }): number {
	let max = 0;
	for (const it of row.items) {
		max = Math.max(max, fontSizeOf(it));
	}
	return max;
}

/**
 * 全页正文字号 —— classify 里 `ratio = fontSize / bodySize` 的分母 (2.5.7)。
 *
 * `dominantFontSize` 按**行数**取众数,而这个分母问的是「正文有多大」。封面页
 * 上两者会分道扬镳:jacc-ccta2020-p1 的 6pt 前置信息(单位、利益声明)占了
 * **57.8% 的字符 / 27 行**,7.5pt 的摘要只有 33.1% / 17 行 —— 众数判成 6pt,
 * 于是页面上**任何**比 6pt 大的东西 ratio 都 ≥ 1.1:摘要末行「American College
 * of Cardiology Foundation.」被撕下来当标题(摘要因此断在「on behalf of the」),
 * 栏目条与副题也一并够上了 title 的门槛。2.4.7 曾把 heading 臂的长度上限从
 * 160 收到 70 来压住症状,病灶一直没动。
 *
 * 两条修正:① 按**字符数**计权,一行长正文不该和一行两字的标签同票;
 * ② 众数之上若还有一档**份量可观**的更大字号(≥25% 字符且大出 15% 以上),
 * 取它 —— 小字是脚注,正文不会比脚注还小。份量门槛挡住的是标题:标题只占
 * 百分之几的字符,永远够不上 25%。
 */
export function pageBodySize(lines: SpanLine[]): number {
	const weight = new Map<number, number>();
	const lineCount = new Map<number, number>();
	let total = 0;
	for (const line of lines) {
		const size = line.fontSize;
		if (!(Number.isFinite(size) && size > 0)) {
			continue;
		}
		const chars = Math.max(1, lineText(line).trim().length);
		const bucket = Math.round(size * 2) / 2;
		weight.set(bucket, (weight.get(bucket) ?? 0) + chars);
		lineCount.set(bucket, (lineCount.get(bucket) ?? 0) + 1);
		total += chars;
	}
	if (!total) {
		return 0;
	}
	// 正文按定义是**多行**的。只有一行的字号档不能当正文 —— 否则一个 25 字的
	// 标题就能压过三行短正文(单测「a large short line is classified as a
	// title」正是这个形状)。没有任何一档够两行时退回全部参与,聊胜于无。
	const eligible = [...weight].filter(([bucket]) => (lineCount.get(bucket) ?? 0) >= 2);
	const pool = eligible.length ? eligible : [...weight];
	let mode = 0;
	let modeWeight = -1;
	for (const [bucket, w] of pool) {
		// 同票取大者 —— 与 dominantFontSize 一致(正文压过一串下标)。
		if (w > modeWeight || (w === modeWeight && bucket > mode)) {
			mode = bucket;
			modeWeight = w;
		}
	}
	let best = mode;
	for (const [bucket, w] of pool) {
		if (bucket > best && bucket >= mode * 1.15 && w >= total * 0.25) {
			best = bucket;
		}
	}
	return best;
}

/** A small raised/lowered run is read beside its local base, not beside
 * whichever whole-page row happens to overlap it first. Resolve anchors from
 * all runs before y-sorting: superscripts can appear before their base row. */
function scriptRowAnchors(items: SpanItem[]): Map<SpanItem, SpanItem> {
	const anchors = new Map<SpanItem, SpanItem>();
	for (const script of items) {
		const token = script.text.trim();
		// 5.7 (3132 p4): a radical sign's box hangs half a line above its radicand and was read with
		// the row above ("The standard deviation of√"). It belongs to what stands right after it.
		if (/^√+$/.test(token)) {
			const font = fontSizeOf(script);
			const radicand = items.filter(base =>
				base !== script && !/^√/.test(base.text.trim()) && base.text.trim() && fontSizeOf(base) >= font * 0.95
				&& Math.abs(base.rect[0] - script.rect[2]) <= font * 0.15
				&& script.rect[1] - base.rect[1] >= font * 0.4 && script.rect[1] < base.rect[3] + font * 0.1
			);
			if (font > 0 && radicand.length === 1) anchors.set(script, radicand[0]!);
			continue;
		}
		// Resolve compact indices/references (including alphabetic subscripts),
		// never defer a smaller-font prose sentence or a complete heading.
		const numericIndex = /^[+−-]?\d{1,6}$/u.test(token);
		if (!token || (!numericIndex && [...token].length > 4) || /\s/u.test(token)) continue;
		const size = fontSizeOf(script);
		let nearest: SpanItem | undefined;
		let best = Infinity;
		for (const base of items) {
			const font = fontSizeOf(base);
			if (base === script || size < font * 0.45 || size > font * 0.86 || font <= 0) continue;
			// 5.0 (校验 3084, Medical Physics): a raised number can also PRECEDE
			// its base — the label of a superscript-numbered reference
			// ("⁷S. Rathee, …"). Without this it was read with the row above and
			// fused into a page number there ("12(4), 7437–442").
			const after = script.rect[0] - base.rect[2];
			const before = base.rect[0] - script.rect[2];
			const gap = numericIndex && before >= -font * 0.2 && before <= font * 0.65 && !(after >= -font * 0.2 && after <= font * 0.65) ? before : after;
			if (gap < -font * 0.2 || gap > font * 0.65) continue;
			const rise = script.rect[1] - base.rect[1];
			const lowered = base.rect[3] - script.rect[3];
			const raised = rise >= font * 0.2 && rise <= font * 0.85 && script.rect[3] <= base.rect[3] + font * 0.4;
			const subscript = lowered >= font * 0.2 && lowered <= font * 0.85 && script.rect[1] <= base.rect[1] - font * 0.1;
			if (!raised && !subscript) continue;
			const score = Math.abs(gap) / font + Math.abs((script.rect[1] + script.rect[3]) - (base.rect[1] + base.rect[3])) / font * 0.05;
			if (score < best) {
				best = score;
				nearest = base;
			}
		}
		if (nearest) anchors.set(script, nearest);
	}
	return anchors;
}

/** A run set sideways: far taller than wide (the same test groupIntoRows drops). */
export function isSidewaysRun(i: Pick<SpanItem, 'text' | 'rect' | 'fontSize'>): boolean {
	if (i.text.trim().length < 2) return false;
	const w = i.rect[2] - i.rect[0], h = i.rect[3] - i.rect[1];
	// 5.0 (校验 r22, 3322): a short word turned 90° ("ARTICLE" on the edge tab,
	// 11 wide × 29 tall at 11pt) is not 3× taller than wide, but its box is one
	// font-size wide and several tall — no upright run looks like that. It
	// bridged two reference rows and pulled label "16." onto the line above.
	const size = i.fontSize ?? 0;
	return h > w * 3 || (size > 0 && w <= size * 1.3 && h >= size * 2.2);
}

/**
 * 5.0 (推荐模型校验 2897 末页 / 3386 p9–10): characters of sideways text away
 * from the page edges — a table or caption printed rotated 90° on an upright
 * page. Those runs are dropped from extraction (see groupIntoRows), so the
 * reader is told the table stays in the source language. Edge strips (the
 * "Author Manuscript" / journal watermark down the margin) do not count.
 */
export function sidewaysBodyChars(items: SpanItem[], pageWidth: number): number {
	const edge = pageWidth * 0.08;
	let chars = 0;
	for (const i of items) {
		if (!isSidewaysRun(i)) continue;
		const cx = (i.rect[0] + i.rect[2]) / 2;
		if (cx < edge || cx > pageWidth - edge) continue;
		chars += i.text.replace(/\s+/g, '').length;
	}
	return chars;
}

/** Enough sideways body text to be a rotated table, not a stray rotated label. */
export const ROTATED_TABLE_MIN_CHARS = 120;

/**
 * 真机 4.99.16 (3386 p10): with a rotated table kept original, its SHORT runs
 * ("Value", "–", "99)") are not three times taller than wide and leaked into
 * extraction as fragments. Inside the rotated table's box, runs that are
 * narrow or a few characters long belong to the table and are dropped too;
 * wide upright lines (the page footer, body text) are kept.
 */
function dropRotatedTableRemnants(items: SpanItem[], pageWidth: number): SpanItem[] {
	if (sidewaysBodyChars(items, pageWidth) < ROTATED_TABLE_MIN_CHARS) return items;
	const edge = pageWidth * 0.08;
	const runs = items.filter(i => {
		const cx = (i.rect[0] + i.rect[2]) / 2;
		return isSidewaysRun(i) && cx >= edge && cx <= pageWidth - edge;
	});
	const pad = Math.max(...runs.map(i => i.rect[2] - i.rect[0]), 6);
	const box: Rect = [
		Math.min(...runs.map(i => i.rect[0])) - pad,
		Math.min(...runs.map(i => i.rect[1])) - pad,
		Math.max(...runs.map(i => i.rect[2])) + pad,
		Math.max(...runs.map(i => i.rect[3])) + pad
	];
	return items.filter(i => {
		const cx = (i.rect[0] + i.rect[2]) / 2, cy = (i.rect[1] + i.rect[3]) / 2;
		if (cx < box[0] || cx > box[2] || cy < box[1] || cy > box[3]) return true;
		const w = i.rect[2] - i.rect[0], h = i.rect[3] - i.rect[1];
		return !(h >= w || i.text.trim().length <= 3);
	});
}

export function groupIntoRows(items: SpanItem[]): SpanItem[][] {
	const usable = items.filter((i) => {
		if (!i.text.trim().length || !Number.isFinite(i.rect[1]) || !Number.isFinite(i.rect[3])) {
			return false;
		}
		// Rotated runs — the vertical journal strip along the page edge
		// ("EuroIntervention 2023;18:e1307-e1327") — have boxes far taller
		// than wide. Left in, they share a baseline band with the TITLE and
		// get concatenated into it ("1307− 冠状动脉…"). A normal narrow glyph
		// ("I", "1") is a single character and is kept.
		if (isSidewaysRun(i)) {
			noteDropped([i], 'sideways');
			return false;
		}
		return true;
	});
	if (!usable.length) {
		return [];
	}
	const anchors = scriptRowAnchors(usable);
	const sorted = usable.filter(item => !anchors.has(item)).sort((a, b) => (b.rect[3] - a.rect[3]) || (a.rect[0] - b.rect[0]));
	const rows: { items: SpanItem[]; top: number; bottom: number }[] = [];
	for (const item of sorted) {
		const height = Math.max(1, item.rect[3] - item.rect[1]);
		const centre = (item.rect[1] + item.rect[3]) / 2;
		const itemFont = fontSizeOf(item);
		// 首字下沉 (2.5.1): 段首那个 2–3 行高的大写字母,盒心正好落在【第二行】
		// 的基线带里,于是按中心配对会把它焊成「Acauses of morbidity…」,而真正
		// 的第一行 "cute coronary syndrome…" 反被挤成独立行。下沉首字与第一行是
		// 【顶边】对齐的 (A 顶 167.48 / 第一行顶 167.33,差 0.15;第二行顶
		// 155.34,差 12.1),所以含下沉首字的行改按顶边配对。判据落在「行内最高
		// 的 item 是个 1–2 字符的大字母」上,标题行、上标都不满足,不受影响。
		const row = rows.find((r) => {
			if (hasDropCapLead(r, height)) {
				return Math.abs(r.top - item.rect[3]) <= height * 0.5;
			}
			// 上下标按【纵向重叠】归行 (2.5.4)。按盒心配对时容差取的是**来客
			// 自身**的高度,而下标又矮又偏:chen2023-p2 里 FFR 的下标 CT 高
			// 4.9pt,离本行中心 3.7、离下一行中心 5.8 —— 容差只有 ±2.9,两边都
			// 够不着,于是自成一行。这一行随后被当成新段落的开头:第 2 页输出
			// 「MACE = major adverseCT cardiac events」(下标掉进了下一行),
			// 第 3 页整个右栏段落被劈成两块、第二块以「CT on MACE was
			// explored…」起头。上下标与它所属的那一行必然大面积重叠,与相邻行
			// 只擦一点边,重叠度是比盒心距离稳得多的判据。
			// 判据用【字号】而不是行盒高度: 行盒会随成员增长,一旦它被某个高
			// glyph 撑高,后面每个正常行都会被误判成"小来客"而走上宽松的重叠
			// 匹配 —— aquino2023-p2 的「Exclusion criteria were (a) refusal…」
			// 就是这样被下一行的「…tion to iodine-based…」污染的。上下标的本质
			// 是**字号更小**,这一点不会被行盒的成长带偏。
			if (itemFont > 0 && rowFontSize(r) > 0 && itemFont < rowFontSize(r) * 0.75) {
				// A larger heading in another column can share the row's band.
				// It must not make the next normal body line look like a script.
				// Same-sized runs already overlapping this x-range provide the
				// stable local baseline; unrelated columns cannot move its centre.
				const sameSize = r.items.filter(peer => {
					const size = fontSizeOf(peer);
					return size > 0 && Math.abs(size - itemFont) <= Math.min(size, itemFont) * 0.15;
				});
				const peers = sameSize.filter(peer => Math.min(peer.rect[2], item.rect[2]) > Math.max(peer.rect[0], item.rect[0]));
				const larger = r.items.filter(peer => itemFont < fontSizeOf(peer) * 0.75);
				const separateColumn = larger.every(big =>
					sameSize.every(peer => Math.max(big.rect[0] - peer.rect[2], peer.rect[0] - big.rect[2]) >= itemFont * 0.8)
				);
				if (peers.length && separateColumn) {
					const band = rectOf(peers);
					return Math.abs((band[1] + band[3]) / 2 - centre) <= height * 0.6;
				}
				const overlap = Math.min(r.top, item.rect[3]) - Math.max(r.bottom, item.rect[1]);
				return overlap >= height * 0.5;
			}
			return Math.abs((r.top + r.bottom) / 2 - centre) <= height * 0.6;
		});
		if (row) {
			row.items.push(item);
			row.top = Math.max(row.top, item.rect[3]);
			row.bottom = Math.min(row.bottom, item.rect[1]);
		}
		else {
			rows.push({ items: [item], top: item.rect[3], bottom: item.rect[1] });
		}
	}
	const rowFor = new Map(rows.flatMap(row => row.items.map(item => [item, row] as const)));
	for (const [script, base] of anchors) {
		let anchor = base;
		while (anchors.has(anchor)) anchor = anchors.get(anchor)!; // Font sizes strictly increase; no cycles.
		const row = rowFor.get(anchor)!;
		row.items.push(script);
		row.top = Math.max(row.top, script.rect[3]);
		row.bottom = Math.min(row.bottom, script.rect[1]);
	}
	for (const row of rows) {
		row.items.sort((a, b) => a.rect[0] - b.rect[0]);
	}
	rows.sort((a, b) => b.top - a.top);
	return rows.map(r => r.items);
}

/**
 * Group items into visual lines, never merging across a column gutter.
 * `pageWidth` lets the gutter vote work; without it a conservative gap
 * threshold is used instead.
 */
export function groupIntoLines(items: SpanItem[], pageWidth = 612, pageHeight = 0, referenceList = false, knownGutters: number[] = []): SpanLine[] {
	const rows = groupIntoRows(items);
	if (!rows.length) {
		return [];
	}
	// 分带栏沟 (2.5.10): a page whose column count changes down the page — a
	// two-column body over a three-column reference list — cannot be split by a
	// single page-wide gutter vote (the reference middle column covers the body
	// gutter, so the body columns weld and the whole two-column body's
	// translation is lost). Only when such a regime shift is actually present do
	// we switch to y-aware banded gutters; every uniform page keeps the exact
	// page-wide detectGutters vote, so its line splitting is byte-identical.
	const rowRects = rows.map(row => row.map(i => i.rect));
	// 2.6.0 (radiology2023-p3): 闸门同样喂 plainBandCount —— 表格格子把
	// detectColumns 的 x 投影焊成假单带时 (plainCollapsed),不换分带栏沟就会把
	// "Virtual monoenergetic│Images based on…" 这类相邻列的行焊成一条,后续
	// 网格化只能看到跨列碎片。行还不存在,带数用原始 span 矩形近似 —— 只作
	// 触发判据,真正的分栏证据仍是分带栏沟本身。
	const rawBands = detectColumns(items.map(i => i.rect), pageWidth, pageHeight);
	// 全局沟按分带证据限定纵向作用域 (2.6.3, fletcher2024-p5 实证): 全局投票
	// 的沟从前不限 y,整页每一行都按它切 —— 图注横贯栏沟的页上,注文行恰有
	// 词间隙落在沟 x 处就被拦腰切开("Figure 3:" 被切离注文,注文并进邻栏
	// 正文,译文注文叠印原文)。分带检测知道这条沟的真实纵向通道
	// ([433..21],图注区不在内): 有 ±20pt 对得上的分带沟就用它的跨度(同
	// 一 x 被打断成多段时逐段生效),分带没看见的沟保持不限 (老行为兜底)。
	const bandedAll = detectGuttersBanded(rowRects, pageWidth);
	const bandedActive = !!bandedColumnStamp(rowRects, pageWidth, pageHeight, rawBands.length);
	const gutters: BandedGutter[] = bandedActive ? bandedAll : detectGutters(rowRects, pageWidth).flatMap((x): BandedGutter[] => {
		const matches = bandedAll.filter(g => Math.abs(g.x - x) <= 20);
		return matches.length
			? matches.map(g => ({ x, top: g.top, bottom: g.bottom, coreTop: g.coreTop, coreBottom: g.coreBottom }))
			: [{ x, top: Infinity, bottom: -Infinity }];
	});
	// 弱沟 (审核 2.6.3): 分带通道之外的行不是"这条沟不存在",而是"分带没
	// 凑够 5 行连续证据"—— 一块不足 5 行的短双栏区 (图下两栏说明、双栏作者
	// 单位) 若栏沟又窄于 columnGapThreshold (1.6em),限定作用域后就会左右焊成
	// 一行,而 2.6.3 前不限 y 的全局沟是切开它的。折中: 通道外的行只在间隙
	// ≥1.05em 时按全局沟切 —— 词间隙 (p5 "Figure 3:" 后 0.9em) 保持一行,
	// 真栏沟 (≥1.1em) 照切。
	const pageGutterXs: number[] = detectGutters(rowRects, pageWidth);
	const weakGutterXs: number[] = bandedActive ? [] : pageGutterXs;
	// 5.0 全篇样式: gutters the document's body pages agree on. One applies here
	// only when this page also finds a gutter within 15pt (it really has columns
	// there) — then it decides where the channel is, even if items reach into it
	// (3064 reference pages: right-column numbers at x 303 pushed the page's own
	// gutter centre to 306, and "5. Hoppe … 22. Devresse" welded into one line).
	const confirmedGutters = knownGutters.filter(k => pageGutterXs.some(x => Math.abs(x - k) <= 15));

	// Short multi-column bands can be outvoted by full-width figures/captions.
	// Require three nearby rows with matching gap edges, not a page-wide vote.
	const localGaps = rows.flatMap(row => {
		// 5.0 (联网校验 3384 p10, reference lists only): a justified line spreads ALL its word gaps
		// to ~1.4em. Three such rows can line up by chance and pass the 1.05em
		// test, splitting a reference entry into nine "columns". A gutter is
		// wide compared with the row's own word spacing; a justified gap is not.
		const gaps = row.slice(1).map((item, i) => item.rect[0] - row[i]!.rect[2]).filter(g => g > 0).sort((a, b) => a - b);
		const wordGap = referenceList && gaps.length >= 4 ? gaps[Math.floor(gaps.length / 2)]! : 0;
		return row.slice(1).flatMap((item, i) => {
			const prev = row[i]!;
			const size = fontSizeOf(prev) || 10;
			return Math.abs(fontSizeOf(item) - size) <= size * 0.15
					&& prev.rect[2] - row[0]!.rect[0] >= size * 8
					&& row[row.length - 1]!.rect[2] - item.rect[0] >= size * 8
					&& item.rect[0] - prev.rect[2] >= size * 1.05
					&& item.rect[0] - prev.rect[2] >= wordGap * 1.8
				? [{ left: prev.rect[2], right: item.rect[0], y: (item.rect[1] + item.rect[3]) / 2 }] :
				[];
		});
	});
	// Track a genuinely wide caption band, without imposing its geometry on
	// body rows or a caption printed beside another column.
	const captionRows = new Set<SpanItem[]>();
	let tail: { left: number; bottom: number; size: number } | undefined;
	for (const row of [...rows].sort((a, b) => rectOf(b)[3] - rectOf(a)[3])) {
		const rect = rectOf(row), size = sizeOf(row), text = row.map(i => i.text).join(' ');
		const starts = rect[2] - rect[0] > pageWidth * 0.7 && /^(?:Figure|Fig\.?|Table)\s*\d+[.:]/i.test(text.trim());
		const continues = tail && Math.abs(rect[0] - tail.left) < size
			&& tail.bottom - rect[3] >= -1 && tail.bottom - rect[3] < size * 0.8 && Math.abs(size - tail.size) < size * 0.1;
		const separated = row.some((item, i) =>
			i > 0 && !(i === 1 && /^(?:Figure|Fig\.?|Table)\s*\d+[.:]$/i.test(row[0]!.text.trim())) && item.rect[0] - row[i - 1]!.rect[2] >= size * 0.8
		);
		if ((starts || continues) && !separated) {
			captionRows.add(row);
			tail = { left: rect[0], bottom: rect[1], size };
		}
		else tail = undefined;
	}
	const lines: SpanLine[] = [];
	for (const row of rows) {
		let rowTop = -Infinity;
		let rowBottom = Infinity;
		for (const it of row) {
			rowTop = Math.max(rowTop, it.rect[3]);
			rowBottom = Math.min(rowBottom, it.rect[1]);
		}
		const rowMid = (rowTop + rowBottom) / 2;
		// Only the gutters whose vertical channel spans this row apply (2pt
		// tolerance so a row exactly at a band edge still counts).
		const rowGutters = gutters.filter(g => rowMid <= g.top + 2 && rowMid >= g.bottom - 2);
		// 5.0 (联网校验 3384 p10): banded detection can find "gutters" in a
		// few heavily justified rows whose word gaps line up by chance. Away
		// from the page-wide gutters, a split must beat the row's own word
		// spacing clearly.
		const rowGaps = row.slice(1).map((it, i) => it.rect[0] - row[i]!.rect[2]).filter(g => g > 0).sort((a, b) => a - b);
		const rowWordGap = referenceList && rowGaps.length >= 4 ? rowGaps[Math.floor(rowGaps.length / 2)]! : 0;
		const beatsWordGap = (g: BandedGutter, gap: number): boolean =>
			rowWordGap === 0 || pageGutterXs.some(x => Math.abs(x - g.x) <= 20) || gap >= rowWordGap * 1.8;
		let current: SpanItem[] = [];
		const flush = (): void => {
			if (current.length) {
				lines.push({ items: current, rect: rectOf(current), fontSize: sizeOf(current) });
				current = [];
			}
		};
		for (const item of row) {
			const previous = current[current.length - 1];
			if (previous) {
				const gap = item.rect[0] - previous.rect[2];
				const size = previous.fontSize || (previous.rect[3] - previous.rect[1]) || 10;
				// Slack on the LEFT of the voted gutter: a hyphenated line overhangs
				// a few points into the gutter, and requiring the line to end
				// strictly before the gutter centre let that single line bridge the
				// two columns into one scrambled line (三栏页连字符悬垂焊行).
				const slack = Math.min(6, size * 0.6);
				const crossesGutter = (gap >= size * 0.8 && confirmedGutters.some(k => previous.rect[2] <= k + slack && item.rect[0] >= k - 1))
					|| ((!captionRows.has(row) || gap >= size * 0.8) &&
						rowGutters.some(g =>
							crossesLineGutter(previous.rect[2], item.rect[0], g, slack, size) && beatsWordGap(g, gap)
							&& (inChannelCore(g, rowMid) || gap >= size * 0.8)
							// 校验 r24 (2795 p2): a channel only the banded vote sees, far from
							// every page-wide gutter, splits at a column-sized gap, not a word gap
							// (five sparse wide rows — a heading beside the other column — made a
							// "gutter" inside the left column of a justified page).
							&& (gap >= size * 0.8 || pageGutterXs.length === 0 || pageGutterXs.some(x => Math.abs(x - g.x) <= 20))
						))
					|| (gap >= size * 1.05 && weakGutterXs.some(x => previous.rect[2] <= x + slack && item.rect[0] >= x));
				const repeatedLocalGap = gap >= size * 1.05
					&& Math.abs(fontSizeOf(item) - size) <= size * 0.15
					&& previous.rect[2] - row[0]!.rect[0] >= size * 8
					&& row[row.length - 1]!.rect[2] - item.rect[0] >= size * 8
					&& localGaps.filter(g =>
						Math.abs(g.y - rowMid) <= size * 4 && Math.abs(g.left - previous.rect[2]) <= 2 && Math.abs(g.right - item.rect[0]) <= 2
					).length >= 3;
				// TRACE 6.0 (3098 p7): a left column with a ragged edge ends elsewhere on every line; the column
				// beside it starts at one place. Its longest line came within 1.5em and took the right column's
				// line along ("… in early phase clinical routine clinical practice …").
				const columnStart = gap >= size * 1.05
					&& Math.abs(fontSizeOf(item) - size) <= size * 0.15
					&& previous.rect[2] - current[0]!.rect[0] >= size * 8
					// Two columns of text, not the cells of a table or a list's numbers.
					&& current[0] === row[0] && row.filter((it, k) => k > 0 && it.rect[0] - row[k - 1]!.rect[2] >= size * 1.05).length === 1
					&& row[row.length - 1]!.rect[2] - item.rect[0] >= size * 8
					&& localGaps.filter(g => Math.abs(g.y - rowMid) <= size * 4 && Math.abs(g.right - item.rect[0]) <= 1).length >= 4;
				// A wide gap in a heavily justified row is word spacing, unless it
				// spans a page-wide gutter or clearly beats the row's spacing (5.0).
				const spansPageGutter = pageGutterXs.some(x => previous.rect[2] <= x + slack && item.rect[0] >= x - slack);
				const wideGap = gap > columnGapThreshold(size) && (rowWordGap === 0 || spansPageGutter || gap >= rowWordGap * 1.8);
				if (crossesGutter || repeatedLocalGap || columnStart || wideGap) {
					flush();
				}
			}
			current.push(item);
		}
		flush();
	}
	rejoinTabbedLabels(lines, referenceList);
	rejoinGlossaryRows(lines);

	// Publisher boilerplate ("This copy is for personal use only…") is dropped
	// BY CONTENT here, BEFORE the ordering pass runs its own column detection —
	// on page 1 the notice sits mid-page across the gutter where the
	// position-based furniture filter can't see it.
	const kept = lines.flatMap(l => {
		if (!isPublisherBoilerplateLine(lineText(l))) return [l];
		// A conclusion may finish with one word on the copyright baseline. Keep
		// that independently positioned word instead of dropping it with the imprint.
		const at = l.items.findIndex(i => isPublisherBoilerplateLine(i.text));
		const prefix = at > 0 ? l.items.slice(0, at) : [];
		if (keepsProsePrefix(prefix)) {
			noteDropped(l.items.slice(at), 'boilerplate');
			return [{ items: prefix, rect: rectOf(prefix), fontSize: sizeOf(prefix) }];
		}
		noteDropped(l.items, 'boilerplate');
		return [];
	});

	// Reading order: full-width lines first (title/abstract), then column by
	// column, each top to bottom.
	const bands = detectColumns(kept.map(l => l.rect), pageWidth, pageHeight);
	const columnFor = new Map<SpanLine, number>();
	for (const line of kept) {
		columnFor.set(line, columnOf(line.rect, bands, pageWidth));
	}
	for (const line of shortFullWidthLines(kept, columnFor)) {
		columnFor.set(line, -1);
	}
	kept.sort((a, b) => {
		const ca = columnFor.get(a)!;
		const cb = columnFor.get(b)!;
		return ca !== cb ? ca - cb : (b.rect[3] - a.rect[3]) || (a.rect[0] - b.rect[0]);
	});
	return kept;
}

/**
 * TRACE 6.0 (3278 p1): the last line of a paragraph set across the page is short, so by its width it stood in the
 * first column, and was read apart from the lines around it ("artery. contrast, and … Purpose Preliminary …").
 * Alone on its row, right between full-width lines of its size that start where it does, it is one of them. Two of
 * them above it, the nearer one in mid-sentence: a paragraph, not entries of a line each, which are left apart.
 */
function shortFullWidthLines(lines: SpanLine[], columnFor: ReadonlyMap<SpanLine, number>): SpanLine[] {
	const wide = lines.filter(l => columnFor.get(l) === -1);
	if (wide.length < 2) return [];
	return lines.filter((l) => {
		if (columnFor.get(l) === -1) return false;
		const size = l.fontSize || 10;
		const like = wide.filter(w => Math.abs(w.rect[0] - l.rect[0]) <= 1.5 && Math.abs(w.fontSize - size) <= size * 0.1);
		const near = (gap: number): boolean => gap >= -size * 0.4 && gap <= size * 0.9;
		const above = like.find(w => near(w.rect[1] - l.rect[3]));
		return !!above && !/[.;:!?][)\]”"’\d\s]*$/.test(lineText(above)) && like.some(w => w !== above && near(w.rect[1] - above.rect[3])) &&
			like.some(w => near(l.rect[1] - w.rect[3]))
			&& !lines.some(o => o !== l && Math.min(o.rect[3], l.rect[3]) - Math.max(o.rect[1], l.rect[1]) > size * 0.4);
	});
}

const TABBED_LABEL = /^(?:\(?\d{1,3}[.)]|\[\d{1,3}\]|[•▪●◦–-])$/;

/**
 * 5.0 (推荐模型校验 2721): a manuscript list written "13.⇥Feuchtner G, …" puts
 * a tab of ~1.75em after the number, which the column-gap rule splits off.
 * The label then joined the entry ABOVE. When the entry's next lines return
 * to the label's left edge (not the text's), the label and text are one
 * line; a real label column would have its continuation under the text.
 */
function rejoinTabbedLabels(lines: SpanLine[], referenceList = false): void {
	for (let i = 0; i < lines.length; i++) {
		const label = lines[i]!;
		if (label.items.length !== 1 || !TABBED_LABEL.test(label.items[0]!.text.trim())) continue;
		const size = label.fontSize || 10;
		if (label.rect[2] - label.rect[0] > size * 2.5) continue;
		const sameRow = (l: SpanLine): boolean => Math.abs(l.rect[3] - label.rect[3]) <= size * 0.3 && Math.abs(l.rect[1] - label.rect[1]) <= size * 0.3;
		const textIndex = lines.findIndex((l, j) =>
			j !== i && sameRow(l) && l.rect[0] > label.rect[2]
			&& l.rect[0] - label.rect[2] <= size * 4 && Math.abs(l.fontSize - size) <= size * 0.15
			&& !lines.some(m => m !== l && m !== label && sameRow(m) && m.rect[0] > label.rect[2] && m.rect[0] < l.rect[0])
		);
		if (textIndex < 0) continue;
		const text = lines[textIndex]!;
		const below = (l: SpanLine): boolean =>
			l.rect[3] < label.rect[1] && label.rect[1] - l.rect[3] <= size * 2.6 && Math.abs(l.fontSize - size) <= size * 0.15;
		const underLabel = lines.some(l => below(l) && Math.abs(l.rect[0] - label.rect[0]) <= 1.5 && l.rect[2] > text.rect[0] + size * 4);
		const underText = lines.some(l => below(l) && Math.abs(l.rect[0] - text.rect[0]) <= 1.5);
		// 5.0 (校验 r22, 3036 p5 / 3322 p11): on a reference list a label column
		// with the continuation under the TEXT is a hanging indent — the label
		// still belongs to the text on its own row. Left apart, the bare "13."
		// joined the column above as a block of its own and the unlabelled
		// entries welded in pairs.
		if (!referenceList && (!underLabel || underText)) continue;
		const items = [...label.items, ...text.items];
		lines[i] = { items, rect: rectOf(items), fontSize: sizeOf(items) };
		lines.splice(textIndex, 1);
		if (textIndex < i) i--;
	}
}

/**
 * 校验 r23 (3276 p7): an abbreviation list sets the term and its expansion
 * in two aligned columns ("CI │ Confidence interval"). Each row is one entry;
 * split, the terms and expansions were stacked as two lists and a narrow gap
 * ("PCCT Photon counting CT") welded one row into the stack above. At least
 * three rows whose terms share a left edge and whose expansions share another.
 */
const GLOSSARY_TERM = /^[A-Z][A-Za-z0-9\-/]{0,7}$/;
/** Lines that are one entry of a list each (glossary rows): never welded to a neighbour. */
const ENTRY_LINES = new WeakSet<SpanLine>();
function rejoinGlossaryRows(lines: SpanLine[]): void {
	const terms = lines.filter(l => GLOSSARY_TERM.test(lineText(l).trim()) && (lineText(l).match(/[A-Z]/g) ?? []).length >= 2);
	const size = (l: SpanLine): number => l.fontSize || 10;
	const sameRow = (a: SpanLine, b: SpanLine): boolean => Math.abs(a.rect[1] - b.rect[1]) <= size(a) * 0.3 && Math.abs(a.rect[3] - b.rect[3]) <= size(a) * 0.3;
	const pairs: Array<[SpanLine, SpanLine]> = [];
	for (const term of terms) {
		// The row holds exactly the term and a worded expansion — a table row has
		// more cells, or numbers beside its label.
		// (Lines left of the term are another column.)
		const row = lines.filter(l => l !== term && sameRow(l, term) && l.rect[0] > term.rect[2] - 1).sort((a, b) => a.rect[0] - b.rect[0]);
		const right = row[0] && !(row[1] && row[1].rect[0] - row[0].rect[2] <= size(term) * 6) ? row[0] : undefined;
		if (
			right && right.rect[0] > term.rect[2] && right.rect[0] - term.rect[2] <= size(term) * 6
			&& Math.abs(right.fontSize - term.fontSize) <= size(term) * 0.15
			&& /^\p{L}[\p{L}'’\-]*(?:\s+\p{L}[\p{L}'’\-]*)*$/u.test(lineText(right).trim()) && /\p{Ll}{3}/u.test(lineText(right))
		) pairs.push([term, right]);
	}
	const joined = new Set<SpanLine>();
	for (const [term, right] of pairs) {
		const aligned = pairs.filter(([t, r]) =>
			Math.abs(t.rect[0] - term.rect[0]) <= 1.5 && Math.abs(r.rect[0] - right.rect[0]) <= 1.5 && Math.abs(t.rect[1] - term.rect[1]) <= size(term) * 8
		);
		if (aligned.length < 3) continue;
		const i = lines.indexOf(term);
		const j = lines.indexOf(right);
		if (i < 0 || j < 0 || joined.has(term)) continue;
		const items = [...term.items, ...right.items];
		const line = { items, rect: rectOf(items), fontSize: sizeOf(items) };
		ENTRY_LINES.add(line);
		joined.add(term);
		lines[i] = line;
		lines.splice(j, 1);
	}
}

/** Join the runs of a line into text, inserting spaces where there are gaps. */
/**
 * 5.1: a line set entirely in bold — the letters, not the punctuation or a
 * section number, decide ("4. Discussion" has a bold "4." too, but a regular
 * "2." before a bold word still counts). Undefined weights read as regular.
 */
/**
 * The items before a copyright / reprint item on the same baseline (5.2,
 * 审核 B-N1): body text that ends a sentence there ("…image resolution
 * across all scanners." then "© 2020 …") is kept; furniture before the
 * imprint (a journal name, a DOI fragment) is not. Before 5.2 only a single
 * one-word item survived, so a six-word end of an abstract vanished.
 */
export function keepsProsePrefix(prefix: SpanItem[]): boolean {
	if (!prefix.length) return false;
	const text = prefix.map(i => i.text).join(' ').replace(/\s+/g, ' ').trim();
	if (isPublisherBoilerplateLine(text)) return false;
	if (!/[.!?;:)\]”’"]$/.test(text)) return false;
	return /\b[a-z][a-z-]{1,}\b/.test(text) && !/^(?:doi|https?:|www\.)/i.test(text);
}

export function lineIsBold(line: SpanLine): boolean {
	let bold = 0, regular = 0;
	for (const it of line.items) {
		const letters = it.text.replace(/[^\p{L}]/gu, '').length;
		if (it.bold) bold += letters; else regular += letters;
	}
	return bold >= 3 && regular <= bold * 0.05;
}

export function lineText(line: SpanLine): string {
	return joinSemanticSpans(line.items, { fontSize: line.fontSize, spaceThreshold: .18 });
}

/**
 * Merge consecutive lines into paragraphs.
 *
 * Every geometric break signal is filtered through shouldBreak(), which
 * refuses to end a paragraph after a line that ran to its column's right
 * margin — that line wrapped, so the sentence continues on the next one.
 */
/** 5.0: a line that ends the way a reference entry ends — year, volume:pages, DOI, URL, PubMed tag. */
const ENTRY_END = /(?:\b(?:19|20)\d{2}[a-z]?\)?|\d+\s*[-–]\s*[eE]?\d+|\d+:\s*[eE]?\d+[A-Z]?|doi:\s*\S+|https?:\/\/\S+|\[PubMed[^\]]*\]|PMID:?\s*\d+)\s*\.?\s*$/;

/** "Weifeng Han" / "Mary-Jo O'Neil" — two to four capitalised words, nothing else. */
const PERSON_NAME_LINE = /^\p{Lu}[\p{L}'’.-]+(?:\s+\p{Lu}[\p{L}'’.-]+){1,3}$/u;
const BARE_EMAIL_LINE = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/;
/** Directly below, left-aligned, at most a line gap apart. */
function lineStacksOver(a: SpanLine, b: SpanLine): boolean {
	const size = a.fontSize > 0 ? a.fontSize : 10;
	const gap = a.rect[1] - b.rect[3];
	return gap >= -size * 0.3 && gap < size * 0.8 && Math.abs(a.rect[0] - b.rect[0]) <= size * 0.5;
}

/**
 * 5.0 第 5 步 (wu2026-p1): a contact record set as a name over its e-mail
 * address is one item. Two contact columns side by side interleave in line
 * order, so the pair is never adjacent there; the name broke off alone
 * ("Weifeng Han", open to transliteration) and whether the two were rejoined
 * hung on a table guess elsewhere on the page. Join them by geometry.
 */
function joinContactStacks(paragraphs: SpanLine[][]): SpanLine[][] {
	const out = paragraphs.map(p => [...p]);
	for (let i = 0; i < out.length; i++) {
		const name = out[i]!;
		if (name.length !== 1 || !PERSON_NAME_LINE.test(lineText(name[0]!).trim())) continue;
		const j = out.findIndex((p, k) => k !== i && p.length === 1 && BARE_EMAIL_LINE.test(lineText(p[0]!).trim()) && lineStacksOver(name[0]!, p[0]!));
		if (j < 0) continue;
		out[i] = [...name, ...out[j]!];
		out.splice(j, 1);
		if (j < i) i--;
	}
	return out;
}

/** How far a numbered list may jump (a mis-set label, a dropped line) and still count as the same list. */
const ENTRY_NUMBER_SKIP = 5;

/**
 * The label of a numbered entry: "521. Carotid…" / "[12] Smith" → 521 / 12.
 * Not a tail line ("93. doi: 10…" continues the entry above), not a bare
 * number, not a year or a volume.
 */
export function entryNumberOf(text: string): number | null {
	const m = /^\s*(?:\[(\d{1,4})\]|(\d{1,4})\.)\s+(?=\S)/.exec(text)
		// Karger / Vancouver variants set the label without a period ("1 van Everdingen KJ,").
		?? (startsReferenceEntry(text) ? /^\s*(\d{1,4})\s+(?=\S)/.exec(text) : null);
	if (!m || isReferenceTailLine(text)) return null;
	const n = Number(m[1] ?? m[2]);
	return n >= 1 && n < 1900 ? n : null;
}

export interface ParagraphContext {
	/** The whole page is (part of) a reference list: entry boundaries count as breaks. */
	referencePage?: boolean;
	/**
	 * The page carries the heading that starts a reference list: only lines
	 * below it in its own column are in the list — the body above the heading
	 * and the other columns keep body rules.
	 */
	referenceHeadingRect?: Rect;
	/** The page is a book index: one entry per line (校验 r23, 3200). */
	indexPage?: boolean;
	/** 5.0 全篇样式: measured first-line indent (pt) and the body size it was measured at. */
	paragraphIndent?: number;
	bodyFontSize?: number;
	/**
	 * Median line width to judge short lines by, when the lines passed are a
	 * subset of the page's (furniture taken out): the short-line test must not
	 * shift because a few short page-number lines left the stream.
	 */
	medianLineWidth?: number;
}

/** 中位行宽 (BabelDOC ParagraphFinding): 短行分段基准。 */
export function medianLineWidthOf(lines: SpanLine[]): number {
	const widths = lines.map(l => l.rect[2] - l.rect[0]).filter(w => w > 0).sort((a, b) => a - b);
	return widths.length ? widths[Math.floor(widths.length / 2)]! : 0;
}

export function groupIntoParagraphs(
	lines: SpanLine[],
	pageWidth = 612,
	pageHeight = 0,
	obstacles: Rect[] = [],
	gridRows: GridRowBarriers | GridRowBarriers[] | null = null,
	context: ParagraphContext = {}
): SpanLine[][] {
	if (!lines.length) {
		return [];
	}
	const bands = detectColumns(lines.map(l => l.rect), pageWidth, pageHeight);
	const columns = lines.map(l => columnOf(l.rect, bands, pageWidth));
	let textLeft = Infinity;
	let textRight = -Infinity;
	for (const line of lines) {
		textLeft = Math.min(textLeft, line.rect[0]);
		textRight = Math.max(textRight, line.rect[2]);
	}
	const marginOf = (index: number): ColumnBand => {
		const column = columns[index]!;
		const band = column >= 0 ? bands[column] : undefined;
		return band ?? { left: Number.isFinite(textLeft) ? textLeft : 0, right: Number.isFinite(textRight) ? textRight : pageWidth };
	};

	const medianLineWidth = context.medianLineWidth ?? medianLineWidthOf(lines);

	const paragraphs: SpanLine[][] = [];
	let current: SpanLine[] = [];
	// 5.0 (校验 r22, 2852 p74): the running entry number of a numbered list. The
	// next number is the next entry whatever follows it — an organisation author
	// ("521. Carotid Stenting Guidelines Committee"), glued initials
	// ("524. Masdeu JC, Irimia P,Asenbaum S"), "535. Deleted in proof.",
	// a lower-case particle ("536. de Bruijn SF") — none of which the author
	// patterns recognise.
	let entryNo: number | null = null;
	const flush = (): void => {
		if (current.length) {
			paragraphs.push(current);
			current = [];
		}
	};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		current.push(line);
		const next = lines[i + 1];
		if (!next) {
			break;
		}
		if (semanticBoundary(lineText(line), lineText(next))) {
			flush();
			continue;
		}
		// 校验 r23 (3200): on an index page every line is an entry; only a line of
		// bare locators wraps the entry above.
		if (context.indexPage) {
			if (!isIndexLocatorLine(lineText(next)) || !linesShareColumn(line.rect, next.rect)) flush();
			continue;
		}
		if (ENTRY_LINES.has(line) || ENTRY_LINES.has(next)) {
			flush();
			continue;
		}
		// Isolate page furniture before a full-width body line can absorb it.
		const footer = (l: SpanLine): boolean =>
			isFooterDate(lineText(l), l.rect, pageHeight) || isJournalFurniture(lineText(l), l.rect, pageHeight) ||
			pageHeight > 0 && l.rect[3] < pageHeight * 0.1
				&& (/^\d{1,4}$/.test(lineText(l).trim()) || /^(?:[\w.-]+\.(?:org|com|edu)\b|Radiology:\s*Volume\b)/i.test(lineText(l).trim()));
		if (footer(line) !== footer(next)) {
			flush();
			continue;
		}
		// 边框硬屏障: a figure between two lines separates layout regions.
		if (obstacleBetween(line.rect, next.rect, obstacles)) {
			flush();
			continue;
		}
		// 网格行线硬屏障 (2.12.15):两行之间隔着一条表格行线,就是两个格。
		if (gridRows && gridRowBetween(line.rect, next.rect, gridRows)) {
			flush();
			continue;
		}

		const size = line.fontSize > 0 ? line.fontSize : 10;
		const margins = marginOf(i);
		const heading = context.referenceHeadingRect;
		// Below the heading in the heading's own column only: what sits in another
		// column on that page may be body or declarations (3285 p8, 2721 p8).
		const inList = (l: SpanLine): boolean =>
			!!heading && l.rect[3] <= heading[1] + 1
			&& Math.min(l.rect[2], margins.right) - Math.max(l.rect[0], margins.left) > 0
			// the heading overlaps this column or hangs in the margin just left of it
			// (PMC manuscripts set "References" at x 90 beside a column starting at 150)
			&& heading[0] <= margins.right && heading[2] >= margins.left - 80;
		const referenceContext = !!context.referencePage || (inList(line) && inList(next));
		const lineNo = referenceContext ? entryNumberOf(lineText(line)) : null;
		// A mis-set label (2852: entry 531 printed as "535") must not derail the rest.
		if (lineNo !== null && (entryNo === null || Math.abs(lineNo - entryNo) <= ENTRY_NUMBER_SKIP)) entryNo = lineNo;
		const nextNo = referenceContext ? entryNumberOf(lineText(next)) : null;
		const nextInSequence = entryNo !== null && nextNo === entryNo + 1;
		// 5.0 全篇样式: a body-size line is indented relative to this document's
		// measured first-line indent (0.75em in 2757 / 3285 — the fixed 0.8em never
		// saw it); other sizes, or no measurement, keep the old 0.8em.
		const indentThreshold = (l: SpanLine): number => {
			const measured = context.paragraphIndent ?? 0;
			const lineSize = l.fontSize > 0 ? l.fontSize : size;
			return measured > 0 && context.bodyFontSize && Math.abs(lineSize - context.bodyFontSize) < 0.6 ? measured * 0.6 : lineSize * 0.8;
		};
		const brk = shouldBreak({
			fontSize: size,
			gap: line.rect[1] - next.rect[3],
			wrapped: reachesRightMargin(line.rect, margins.right, size),
			// Column continuity is decided by GEOMETRY, not the band index. On a
			// narrow two-column page the column detector flips a line's index
			// from one row to the next; trusting that index cut paragraphs into
			// one-line blocks (each then translated alone and half of them left
			// in English). Two stacked lines that share an x-range are the same
			// column whatever the index said; lines in different columns never
			// share an x-range, so this can't interleave the two columns either.
			newColumn: next.rect[3] > line.rect[3] + size || !linesShareColumn(line.rect, next.rect),
			// 真机 4.99.16 (3084 p8): a line starting where the line above starts
			// continues it — hanging-label reference lists sit 0.8em right of the
			// band edge on EVERY continuation line, not just the first.
			// 校验 r23 (3363 / 3007): under a line that starts a numbered entry, the
			// next line sits at the text edge after the label — a hanging indent,
			// not a new paragraph — unless it starts the next entry itself.
			indented: !(lineNo !== null && nextNo === null)
				&& next.rect[0] > margins.left + indentThreshold(next) && next.rect[0] > line.rect[0] + Math.min(size * 0.5, indentThreshold(next)),
			// 对称跳变 (2.5.13, wu2026-p4 实证): 除数取两行字号的较小者。原式
			// 除以【当前行】字号,于是 10pt 正文接 12pt 标题 = 2/10 = 0.20 能断,
			// 而 12pt 标题接 10pt 正文 = 2/12 = 0.167 断不了 —— 每个压在正文上
			// 的小节标题都向下焊死(标题恰好接近满栏宽时,wrapped 守卫又拦掉
			// 兜底的间距断段)。"Polyp detection rate and reader confidence"
			// 就这样连标题带首段焊成一块,标题结构在译文页消失。
			fontJump: size > 0 && next.fontSize > 0 && Math.abs(next.fontSize - size) / Math.min(size, next.fontSize) >= FONT_JUMP_RATIO,
			// 5.0 (校验 2877): one contact record per line — two consecutive
			// lines that each carry an e-mail address are separate items.
			listStart: looksLikeListStart(lineText(next)) || (HAS_EMAIL.test(lineText(line)) && HAS_EMAIL.test(lineText(next)))
				|| /^\s*[■□●○•▪▫◆◇▶►‣⁃]\s/.test(lineText(next))
				// "…(jh11200@rjh.com.cn)." then "Published Online: …" / "doi:10…": a new field.
				// Not inside a reference list, where "doi:10…" continues the entry above.
				|| (!referenceContext && /[.)]\s*$/.test(lineText(line)) &&
					/^\s*(?:\p{Lu}[\p{Ll}]+(?:\s\p{Lu}?[\p{Ll}]+){0,3}:\s|doi:\s?10\.)/u.test(lineText(next))),
			// In a reference list, line length says nothing (an author line ends
			// early, 3064 entry 16); only the start of the next entry does.
			shortLine: medianLineWidth > 0
				&& (line.rect[2] - line.rect[0]) < medianLineWidth * 0.7
				&& !startsContinuation(lineText(next))
				&& (!referenceContext || startsReferenceEntry(lineText(next)) || startsUnnumberedEntry(lineText(next))),
			leaderDots: hasLeaderDots(lineText(line)),
			// 5.1: a body-size heading set in bold ("4. Discussion" in 2638) sits on
			// the paragraph above with a gap under 1.7em and is short, so only the
			// break after it fired — it was welded onto the previous paragraph's
			// last line. A change between an all-bold short line and a regular line
			// ends the paragraph. Not in reference lists (bold volume numbers,
			// bold author names) and not for a bold line that fills the column
			// (a bold sentence inside a paragraph, a highlighted finding).
			weightChange: !referenceContext && weightBoundary(line, next, medianLineWidth),
			// 5.0 (2877 p18): unnumbered entries ("…In, 2011" / "Benomar A, Zarour E, …")
			// were welded in pairs — the first line filled its column. On a known
			// reference page an entry end followed by an entry start is a boundary.
			entryBoundary: nextInSequence ||
				(referenceContext && ENTRY_END.test(lineText(line)) && (startsReferenceEntry(lineText(next)) || startsUnnumberedEntry(lineText(next))))
		});
		if (brk) {
			flush();
		}
	}
	flush();
	return paragraphs;
}

/** 5.1: one of the two lines is a short all-bold heading line and the other is regular text. */
function weightBoundary(line: SpanLine, next: SpanLine, medianLineWidth: number): boolean {
	const a = lineIsBold(line), b = lineIsBold(next);
	if (a === b) return false;
	const heading = a ? line : next;
	const text = lineText(heading).trim();
	const width = heading.rect[2] - heading.rect[0];
	const other = lineText(a ? next : line).trim();
	return text.length <= 90 && (medianLineWidth <= 0 || width < medianLineWidth * 0.85)
		// the regular side must be text, not a lone page number or a symbol
		&& /\p{L}{2,}/u.test(other)
		// a bold caption label keeps its caption ("Fig. 4. Follow-up MRI of the brain." + panels, 2827)
		&& !/^(?:fig(?:ure)?\.?|table|图|表)\s*\d/i.test(text)
		// a bold run inside a sentence is not a heading: before a bold line the
		// regular line must have ended its sentence ("…Mono+ or" / "Conv. CT.", 3225);
		// after one, the regular line must not start in lower case
		&& (a ? !/^[a-z]/.test(other) : /[.:!?)\]]$/.test(other));
}

/**
 * A block that is ONLY a figure label — "Figure 6:", "Fig. 2.", "图 3" —
 * with the caption text torn into the next block.
 */
export function isBareFigureLabel(text: string): boolean {
	return /^(figure|fig\.?|图)\s*\d+\s*[.:：]?\s*$/i.test(text.trim());
}

/**
 * TRACE P2 (A11): a caption label set in spaced capitals — "F I G U R E 2",
 * "T A B L E 2", "TA B L E 1" (Wiley, JACC) — read with its spaces closed up, so
 * it is recognised like "FIGURE 2". Only a spaced run that closes up to FIGURE,
 * FIG or TABLE is touched.
 */
export function closeSpacedLabel(text: string): string {
	const m = /^\s*((?:[A-Z]{1,2} ){2,}[A-Z]{1,2})(?= ?\d)/.exec(text);
	if (!m) return text;
	const word = m[1]!.replace(/ /g, '');
	return /^(?:FIGURE|FIG|TABLE)$/.test(word) ? word + text.slice(m[0].length) : text;
}

function classify(text: string, fontSize: number, bodySize: number, lineCount: number, lines: string[] = [], isTableLine = false, allBold = false): BlockType {
	const label = closeSpacedLabel(text);
	if (/^(figure|fig\.?|table|图|表|圖)\s*\d+/i.test(label)) {
		return /^(table|表)/i.test(label) ? 'table' : 'caption';
	}
	const ratio = bodySize > 0 ? fontSize / bodySize : 1;
	// 5.1: the weight the text layer never had. Before the list arms: "4."
	// opens an ordered list at body size, and the coalescer welds lists onto
	// the paragraph above. A short block whose every line
	// is bold, at body size or larger, is a subheading ("4. Discussion" in 2638,
	// glued onto the paragraph above by the region coalescer as a "paragraph").
	// A bold run that ends a sentence and runs on is a highlighted finding, not a
	// heading — the length cap keeps those out.
	// Larger bold type is left to the title arm below (a wrapped title arrives line
	// by line and is rejoined only as 'title').
	if (
		allBold && !isTableLine && lineCount <= 2 && text.length < 90 && ratio >= 0.9 && ratio < 1.35
		&& !/^[a-z]/.test(text.trim()) && !/[,;]$/.test(text.trim())
	) {
		return 'heading';
	}
	// Bullet lists are always lists; a single-level numbered item ("1." "2)"
	// "10.") is a list ONLY at body font size — a larger "3. Model Architecture"
	// is a section heading, so it falls through to the heading test below. This is
	// what keeps a page-foot numbered list from being read as a big heading while
	// still recognising numbered section headings.
	if ((looksLikeListStart(text) && /^[•▪◦‣·*–—-]\s/.test(text.trim())) || (isOrderedListStart(text) && ratio < 1.1)) {
		return 'list';
	}
	// 块级列表/目录判定 (2.4.4, 移植自 MinerU `__is_list_or_index_block`): 上面
	// 两条只看块**开头**那一行 —— 多个条目被黏成一个块时,后续条目的标记都在
	// 块中间,看不见。这条改看**行的分布**,把黏成一团的参考文献/条目列表/目录
	// 认回列表,从而不再被 planMerges 并进相邻正文段。排在 title/heading 之前:
	// 三行各自以句号收尾的块是条目列表,不是标题,即便它的字号偏大。
	if (looksLikeListBlock(lines)) {
		return 'list';
	}
	// A title is a large, short block — but it WRAPS. "Virtual Noncalcium
	// Dual-Energy CT: Detection of Lumbar Disk Herniation in Comparison with
	// Standard Gray-Scale CT" is 3 lines at 2× body; the old `lineCount <= 2`
	// gate dropped it to `paragraph`, so the strict page rendered it at body
	// anchor size, un-bold — the translated title looked missing. The strong
	// ratio (≥1.35) + short length (<250) still pin it to a real title; only
	// the wrap tolerance widens (a large multi-line BODY block would exceed
	// 250 chars long before 4 lines).
	if (lineCount <= 4 && ratio >= 1.35 && text.length < 250) {
		return 'title';
	}
	// The ratio arm below must not promote prose: a body line that merely runs
	// slightly larger than the page's front matter would qualify. A run that
	// BEGINS mid-sentence (lowercase) or ENDS mid-sentence (explicit
	// hyphenation, or a trailing comma) is a prose continuation, never a
	// heading. NOT applied to the title arm above: a real wrapped title splits
	// into fragments that can end with a hyphen ("… Pediatric Photon-") or
	// begin lowercase ("counting CT").
	//
	// 长度上限 160 → 70 (2.4.7, 由 jacc-ccta2020-p1 语料实证): ratio ≥ 1.1 这条
	// 门槛在**字号种类多的封面页**上会连环误判 —— 该页 6.0pt 的单位/披露声明有
	// 26 行、7.5pt 的摘要只有 17 行,于是 dominantFontSize 把 bodySize 判成 6.0pt,
	// 摘要行 ratio = 1.249 越过 1.1,整段摘要被切成「heading + 正文 + heading +
	// heading」四块。真 heading 是**短标签**:全语料 22 个 heading 中位 16 字、
	// 除这两处误判外最长 42 字,而误判的是 108/112 字的摘要行 —— 43~107 之间
	// 是一条干净的空隙,70 落在正中,两侧余量都充足。收紧后该页摘要合并回一整块,
	// 其余 12 页语料快照零改动。
	const proseContinuation = /^[a-z]/.test(text.trim()) || /[-,]$/.test(text.trim());
	if (
		lineCount <= 2 && text.length < 70
		&& ((ratio >= 1.1 && !proseContinuation)
			|| isSectionNumberHeading(text)
			|| /^(abstract|introduction|methods?|results|discussion|conclusions?|references|摘要|引言|方法|结果|讨论|结论)\s*$/i.test(text))
	) {
		return 'heading';
	}
	// 与正文同号的加粗小节标题 (2.5.5, chen2023-p3/p6 实证)。文本层只给
	// text/rect/fontSize —— **看不见 bold**,于是「Model Prognosis Assessment
	// (Study 2)」「Study Sample Characteristics」这类 10pt 加粗小节标题全部落成
	// paragraph,随后被 coalesceRegions 并进邻段,整节结构在译文页上消失
	// (第 6 页最终只剩 3 块)。字号帮不上忙,只能靠排印形态:自成一行、短、
	// 不以句读收尾、每个实词都大写。
	if (!isTableLine && lineCount === 1 && ratio >= 0.95 && ratio <= 1.25 && looksLikeTitleCaseHeading(text)) {
		return 'heading';
	}
	return 'paragraph';
}

/** 标题式排印: 短、无句读收尾、无逗号、每个实词首字母大写。 */
function looksLikeTitleCaseHeading(text: string): boolean {
	const t = text.trim();
	// 长度上限与既有 heading 臂一致;逗号是关键的排除项 —— 作者行
	// (「Qian Chen, MD*」)同样满足"实词全大写",但它带逗号,而小节标题几乎
	// 不带。heading 是元数据过滤的豁免类型,误判会把作者名单放回正文。
	if (t.length < 4 || t.length > 60 || /[,，]/.test(t)) {
		return false;
	}
	if (/[.。;；:：?!？!]$/.test(t)) {
		return false;
	}
	// 停在虚词上的行是没说完的句子,不是标题 —— 复用 2.5.1 的行尾判据。
	// 「Dr. Valentin Fuster on」「Odds Ratio or」都是被版面截断的碎片,
	// 实词确实全大写,却绝不是小节标题。
	if (endsMidSentence(t)) {
		return false;
	}
	const words = t.split(/\s+/).filter(w => /[A-Za-z]/.test(w));
	if (words.length < 2 || words.length > 8) {
		return false;
	}
	// 虚词不参与判定 ——「Study Design and Sample」里的 and 本就该小写。
	const MINOR = new Set(['and', 'or', 'of', 'the', 'a', 'an', 'in', 'on', 'at', 'to', 'for', 'with', 'vs', 'versus', 'per', 'by', 'from']);
	let significant = 0;
	let capitalised = 0;
	for (const w of words) {
		const bare = w.replace(/^[^A-Za-z]+/, '');
		if (!bare || MINOR.has(bare.toLowerCase())) {
			continue;
		}
		significant++;
		if (/^[A-Z]/.test(bare)) {
			capitalised++;
		}
	}
	// 全部实词都大写才算 —— 放宽到"多数"会把「Clinical presentation」「Risk
	// factor」这类表格行标签一并卷进来。
	return significant >= 2 && capitalised === significant;
}

/** 网格行线(PDF y-up)与它们的横向范围。 */
export interface GridRowBarriers {
	ys: number[];
	left: number;
	right: number;
}

export function gridRowBarriers(grid: BorderGrid, pageHeight: number): GridRowBarriers {
	return { ys: grid.rows.map(y => pageHeight - y), left: grid.region.left, right: grid.region.left + grid.region.width };
}

/** 两行(PDF y-up 矩形 [x1, 底, x2, 顶])之间是否隔着一条网格行线,且两行都在网格横向范围内。 */
function gridRowBetween(a: Rect, b: Rect, rows: GridRowBarriers | GridRowBarriers[]): boolean {
	if (Array.isArray(rows)) return rows.some(r => gridRowBetween(a, b, r));
	// 竖向间隙 = [下面那行的顶边, 上面那行的底边]。
	const lo = Math.min(a[3], b[3]);
	const hi = Math.max(a[1], b[1]);
	if (hi <= lo) return false;
	const inGrid = (r: Rect): boolean => r[2] > rows.left && r[0] < rows.right;
	if (!inGrid(a) || !inGrid(b)) return false;
	return rows.ys.some(y => y >= lo - 0.5 && y <= hi + 0.5);
}

/**
 * 同一格里上下紧邻的两个段落合成一个 (2.12.15)。
 *
 * 判据:都在网格里、中间没有行线、x 重叠、间距不到一个字号、字号相同。段落启发式
 * 再怎么想断也不断 —— ESC p16 第三条标题带折成两行,第二行 "oral anticoagulation—Section 4"
 * 被单独切成一块,译文页上留着英文。在段落层做而不是行层:那一行在行序里排在第 0 位
 * (行序是老问题),行层的相邻判断根本碰不到它。
 */
export function mergeGridCellStacks(paragraphs: SpanLine[][], rows: GridRowBarriers | null, allRows: GridRowBarriers[] = []): SpanLine[][] {
	if (!rows || paragraphs.length < 2) return paragraphs;
	const out = paragraphs.map(p => [...p]);
	const bottomLine = (p: SpanLine[]): SpanLine => p.reduce((m, l) => (l.rect[1] < m.rect[1] ? l : m), p[0]!);
	const topLine = (p: SpanLine[]): SpanLine => p.reduce((m, l) => (l.rect[3] > m.rect[3] ? l : m), p[0]!);
	let merged = true;
	while (merged) {
		merged = false;
		for (let i = 0; i < out.length && !merged; i++) {
			const b = bottomLine(out[i]!);
			for (let j = 0; j < out.length; j++) {
				if (i === j) continue;
				if (sameGridCellStack(b, topLine(out[j]!), rows, allRows)) {
					out[i] = [...out[i]!, ...out[j]!];
					out.splice(j, 1);
					merged = true;
					break;
				}
			}
		}
	}
	return out;
}

function sameGridCellStack(a: SpanLine, b: SpanLine, rows: GridRowBarriers, allRows: GridRowBarriers[]): boolean {
	const inGrid = (r: Rect): boolean => r[0] >= rows.left - 1 && r[2] <= rows.right + 1;
	if (!inGrid(a.rect) || !inGrid(b.rect)) return false;
	// 5.0 第 5 步 (校验 r22, 2852 p50): a rule of ANY table on the page stops it.
	// Two recommendation tables share one x range down the page; the lower
	// table's pass merged the upper table's section heading into its first
	// recommendation, because none of the LOWER table's rules lies between them.
	if (gridRowBetween(a.rect, b.rect, allRows.length ? allRows : rows)) return false;
	const overlapX = Math.min(a.rect[2], b.rect[2]) - Math.max(a.rect[0], b.rect[0]);
	if (overlapX <= 0) return false;
	const size = a.fontSize > 0 ? a.fontSize : 10;
	if (b.fontSize > 0 && Math.abs(b.fontSize - size) > 0.5) return false;
	const gap = a.rect[1] - b.rect[3];
	return gap >= -0.5 && gap < size;
}

export interface SpanBuildOptions {
	/** Painted path evidence already collected for border detection. */
	legendSegmentsPdf?: Rect[];
	/** Internal drawing-rule barriers retained across recursive extraction. */
	textRuleRectsPdf?: Rect[];
	/** Internal recursion guard after source-region assignment. */
	regionsAssigned?: boolean;
	panelAnchors?: SourceBlock[];
	pageIndex: number;
	pageHeight: number;
	/** 边框硬屏障: figure rects — in-figure labels dropped, no merges across. */
	imageRectsPdf?: Rect[];
	/** 5.7: numbered equations set apart from the page: no paragraph runs across one. Nothing is dropped for them. */
	equationRectsPdf?: Rect[];
	pageWidth?: number;
	includeReferences?: boolean;
	referencesAlreadyStarted?: boolean;
	/** 5.0 全篇样式: gutter x positions the document's body pages agree on. */
	knownGutters?: number[];
	/** 5.0 全篇样式: whether a reference range starts on this page (undefined = unknown). */
	referencesStartHere?: boolean;
	/** 5.0 全篇样式: measured first-line indent (pt) and body size. */
	paragraphIndent?: number;
	bodyFontSize?: number;
	/** 5.0 全篇样式 (校验 r22): lines repeated at one position across the document. */
	furniture?: readonly FurnitureLine[];
	/**
	 * 边框网格 (2.12.15):行线是硬屏障 —— 两行之间隔着一条网格行线,不许合成一个段落。
	 * ESC p16 实证:灰色小节标题带与紧贴其下的格首行(间距 3.7pt、同一 x)被焊成一块,
	 * 横跨六列退回段落路径后溢出,那一格只剩下半截。行坐标是 top-down,这里换算成 PDF y。
	 */
	grid?: BorderGrid | null;
	grids?: BorderGrid[];
}

export interface SpanBuildResult {
	blocks: SourceBlock[];
	referencesStarted: boolean;
}

/**
 * Which line indices fall inside a detected table region (1.2.0). Runs the same
 * geometric table detector used downstream, but at the LINE level — before prose
 * paragraph grouping welds the grid — so those lines can be held out and gridded
 * cleanly. Conservative by construction: detectTableRegions needs ≥4 aligned
 * numeric-dense cells (or a Table caption), so a prose page yields an empty set
 * and the whole reorder is inert.
 */
export function detectTableLineIndices(lines: SpanLine[], pageHeight: number, em: number, obstaclesPdf: Rect[] = [], anchors: SourceBlock[] = []): Set<number> {
	const out = new Set<number>();
	if (lines.length < 6) {
		return out;
	}
	const items = lines.map((l, i) => ({
		id: String(i),
		text: lineText(l),
		type: 'paragraph' as const,
		box: { left: l.rect[0], top: pageHeight - l.rect[3], width: l.rect[2] - l.rect[0], height: l.rect[3] - l.rect[1] },
		fontSize: l.fontSize
	}));
	// 图片矩形转 top-down 后作为列合并的硬屏障 (1.2.2): 两个数值簇之间隔着一张
	// 图,就绝不是同一张表的相邻列。
	const obstacleBoxes = obstaclesPdf.map(r => ({ left: r[0], top: pageHeight - r[3], width: r[2] - r[0], height: r[3] - r[1] }));
	const guard = detectTableRegions(
		[
			...items,
			...anchors.filter(b => b.type === 'table').map(b => ({
				id: b.id,
				text: b.sourceText,
				type: 'table',
				box: {
					left: b.sourceRegion!.boundsPdf[0],
					top: pageHeight - b.sourceRegion!.boundsPdf[3],
					width: b.sourceRegion!.boundsPdf[2] - b.sourceRegion!.boundsPdf[0],
					height: b.sourceRegion!.boundsPdf[3] - b.sourceRegion!.boundsPdf[1]
				},
				fontSize: b.fontSize
			}))
		],
		em,
		obstacleBoxes
	);
	if (!guard.regions.length && !guard.textRegions.length) {
		return out;
	}
	for (const id of guard.excluded) {
		const n = Number(id);
		if (Number.isInteger(n)) {
			out.add(n);
		}
	}
	return out;
}

/**
 * Manuscript stamps ("ACCEPTED" / "MANUSCRIPT" at 77pt across a 10pt page,
 * 5.0 校验 2877): one item whose box spans several body rows. Grouped as text it
 * welded "Fuhua Yan, …" + "Funding:" + "The authors declare…" into one 86pt
 * "line". A single all-caps word at ≥4× the page's body size is a watermark:
 * it stays on the original page and is never part of a line.
 */
function dropWatermarkWords(items: SpanItem[]): SpanItem[] {
	if (items.length < 8) return items;
	// Body size = the size that carries most characters.
	const weight = new Map<number, number>();
	for (const i of items) {
		const f = Math.round((fontSizeOf(i) || 0) * 2) / 2;
		if (f > 0) weight.set(f, (weight.get(f) ?? 0) + i.text.length);
	}
	const body = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
	if (!(body > 0)) return items;
	const keep = items.filter(i => !((fontSizeOf(i) || 0) >= body * 4 && /^[A-Z][A-Z\- ]{3,24}$/.test(i.text.trim()) && !/\s{2,}/.test(i.text)));
	return keep.length === items.length ? items : keep;
}

export function buildBlocksFromSpans(items: SpanItem[], options: SpanBuildOptions): SpanBuildResult {
	items = keptAfter(items, removeCollapsedTextCopies(items), 'collapsed-copy');
	items = keptAfter(items, dropWatermarkWords(items), 'watermark');
	items = keptAfter(items, dropRotatedTableRemnants(items, options.pageWidth || 612), 'rotated-table');
	if (options.legendSegmentsPdf?.length) {
		const legends = extractLegendItems(items, {
			pageIndex: options.pageIndex,
			pageWidth: options.pageWidth || 612,
			pageHeight: options.pageHeight,
			segments: options.legendSegmentsPdf,
			obstacles: options.imageRectsPdf
		});
		if (legends.blocks.length) {
			const rest = buildBlocksFromSpans(legends.rest, { ...options, legendSegmentsPdf: undefined });
			return { ...rest, blocks: [...rest.blocks, ...legends.blocks] };
		}
	}
	const ruleRows = decorativeTextRows(items);
	const rules = new Set(ruleRows.flat());
	if (rules.size) {
		items = keptAfter(items, items.filter(i => !rules.has(i)), 'decorative-rule');
		options = { ...options, textRuleRectsPdf: [...(options.textRuleRectsPdf ?? []), ...ruleRows.map(rectOf)] };
	}
	// A structured full-width abstract can outvote the two small columns below
	// it. Extract an isolated lower two-column band independently, including its
	// local font size, instead of interleaving affiliation and body lines.
	if (options.pageIndex === 0) {
		const width = options.pageWidth || 612;
		const wide = groupIntoLines(items, width, options.pageHeight).filter(i => i.rect[2] - i.rect[0] > width * .62);
		let cut = wide.length ? Math.min(...wide.map(i => i.rect[1])) : 0;
		let previous = cut;
		for (const line of items.filter(l => l.rect[3] < cut).sort((a, b) => b.rect[3] - a.rect[3])) {
			if (previous - line.rect[3] > 15) {
				cut = previous;
				break;
			}
			previous = Math.min(previous, line.rect[1]);
		}
		const lower = items.filter(i => i.rect[3] < cut);
		if (lower.length >= 15 && cut > 0 && cut < options.pageHeight * .45) {
			const rows = groupIntoLines(lower, width, options.pageHeight);
			const bands = detectColumns(rows.map(l => l.rect), width, options.pageHeight);
			const top = Math.max(...lower.map(i => i.rect[3]));
			const sizes = bands.map((_, col) => dominantFontSize(lower.filter(i => columnOf(i.rect, bands, width) === col).map(i => i.fontSize || 8)));
			if (
				bands.length === 2 && Math.max(...sizes) / Math.min(...sizes) >= 1.3 && cut - top > 15 &&
				bands.every(b => rows.filter(l => l.rect[0] >= b.left - 2 && l.rect[2] <= b.right + 2).length >= 5)
				&& lower.every(i => columnOf(i.rect, bands, width) >= 0)
			) {
				const rest = buildBlocksFromSpans(items.filter(i => !lower.includes(i)), options);
				const blocks = bands.flatMap((_, col) =>
					buildBlocksFromSpans(lower.filter(i => columnOf(i.rect, bands, width) === col), options).blocks.map(b => ({ ...b, column: col }))
				);
				const all = [...rest.blocks, ...blocks];
				return { ...rest, blocks: all.map((b, i) => ({ ...b, id: `page-${options.pageIndex}-local-${i}`, order: i })) };
			}
		}
	}

	const panels = extractPanelTitles(items, options.pageIndex, options.pageHeight);
	if (panels.blocks.length) {
		const rest = buildBlocksFromSpans(panels.rest, { ...options, panelAnchors: [...(options.panelAnchors ?? []), ...panels.blocks] });
		return { ...rest, blocks: [...rest.blocks, ...panels.blocks] };
	}
	const formulas = separateDisplayFormulas(items, options.pageIndex, options.pageHeight);
	if (formulas.blocks.length) {
		const rest = buildBlocksFromSpans(formulas.rest, options);
		return { ...rest, blocks: [...rest.blocks, ...formulas.blocks] };
	}
	const pageWidth = options.pageWidth && options.pageWidth > 0 ? options.pageWidth : 612;
	const glossary = extractAbbreviationTables(items, options.pageIndex, pageWidth, options.pageHeight);
	if (glossary.cells.length) {
		const rest = buildBlocksFromSpans(glossary.rest, options);
		return { ...rest, blocks: [...rest.blocks, ...glossary.cells] };
	}
	// Label/value tables must claim source runs before prose grouping joins
	// descriptions across rows or a coarse outer frame obscures the two columns.
	const twoColumn = extractTwoColumnTables(items, options.pageIndex, options.pageHeight);
	if (twoColumn.blocks.length) {
		const rest = buildBlocksFromSpans(items.filter(i => !twoColumn.used.has(i)), options);
		return { ...rest, blocks: [...rest.blocks, ...twoColumn.blocks] };
	}
	const descriptive = extractDescriptiveTables(groupIntoLines(items, pageWidth, options.pageHeight), options.pageIndex, options.pageHeight);
	if (descriptive.blocks.length) {
		const rest = buildBlocksFromSpans(items.filter(i => !descriptive.used.has(i)), options);
		return { ...rest, blocks: [...rest.blocks, ...descriptive.blocks] };
	}
	const obstacles = options.imageRectsPdf ?? [];
	const captionRegions = obstacles.length
		? imageCaptionRegions(
			groupIntoLines(items, pageWidth, options.pageHeight).map(l => ({ text: lineText(l), rect: l.rect, fontSize: l.fontSize })),
			obstacles
		)
		: [];
	const filteredItems = obstacles.length
		? keptAfter(items, items.filter(i => !insideObstacle(i.rect, obstacles) || withinCaption(i.rect, captionRegions)), 'inside-image')
		: items;
	if (!options.regionsAssigned) {
		const owned = captionOwnership(groupIntoRows(filteredItems), options.pageIndex, pageWidth);
		if (owned.length) {
			const claimed = new Set(owned.flatMap(c => c.rows.flat()));
			const rest = buildBlocksFromSpans(filteredItems.filter(i => !claimed.has(i)), { ...options, regionsAssigned: true });
			const ownerBands = detectColumns(filteredItems.map(i => i.rect), pageWidth, options.pageHeight);
			const captions: SourceBlock[] = owned.map(({ region, rows }, index) => {
				const rect = region.boundsPdf;
				const lines = rows.map(items => ({ items, rect: rectOf(items), fontSize: sizeOf(items) }));
				return {
					id: region.id,
					pageIndex: options.pageIndex,
					order: rest.blocks.length + index,
					type: 'caption',
					sourceText: joinLines(lines.map(lineText)),
					lineRectsPdf: lines.map(l => l.rect),
					...withSpanIds(lineSpanIds(lines)),
					fontSize: sizeOf(rows.flat()),
					boundingBox: { x: rect[0], y: options.pageHeight - rect[3], width: rect[2] - rect[0], height: rect[3] - rect[1] },
					column: columnOf(rect, ownerBands, pageWidth),
					sourceRegion: region
				};
			});
			markImageCaptions(captions, captionRegions);
			return { ...rest, blocks: [...rest.blocks, ...captions] };
		}
	}
	// Grid columns separate source runs BEFORE line grouping can weld neighbouring cells.
	const gridList = options.grids ?? (options.grid ? [options.grid] : []);
	const buckets = new Map<string, SpanItem[]>();
	for (const item of filteredItems) {
		let key = 'prose';
		for (let gi = 0; gi < gridList.length; gi++) {
			const grid = gridList[gi]!;
			const row = rowOfTop(grid, options.pageHeight - (item.rect[1] + item.rect[3]) / 2);
			const col = columnOfX(grid, (item.rect[0] + item.rect[2]) / 2);
			if (row >= 0 && col >= 0) {
				key = `${gi}:${row}:${col}`;
				break;
			}
		}
		const list = buckets.get(key) ?? [];
		list.push(item);
		buckets.set(key, list);
	}
	// 5.0: on a reference list, wide justified word gaps are not gutters (see groupIntoLines).
	// Only continuation pages: a page carrying its own References heading keeps
	// the heading-driven behaviour (body above, list below).
	const pageRawText = filteredItems.map(i => i.text).join(' ');
	const referenceText = !REFERENCES_HEADING_HINT.test(pageRawText) && looksLikeReferenceText(pageRawText);
	const lines = [...buckets.values()].flatMap(items => groupIntoLines(items, pageWidth, options.pageHeight, referenceText, options.knownGutters ?? []));

	// 页面正文字号 = 行字号的众数,不是中位数 (1.2.5)。封面页的前置件
	// (7pt 作者单位 17 行 + 8.5pt 摘要 18 行) 在行数上压过 10pt 正文 (28 行),
	// 中位数落在 8.5 —— 于是每一行 10pt 正文 ratio=1.176 ≥ 1.1 全部被判成
	// heading,逐行走 heading 通道后大面积 unrecovered,译文页整栏保留英文。
	// 众数(0.5pt 桶、平票取大)正确取到 10。
	const bodySize = pageBodySize(lines);

	// 表格行先摘出去 (1.2.0): 数值表的行/列本是网格,但 groupIntoParagraphs 是给
	// 散文设计的 —— 它把标签列跨行黏成一堵墙、把数字列纵向并块,等 structureTableCells
	// 拿到时网格早已被毁 (NEJM「Clinical and Imaging Outcomes」的标签列坍成一块
	// 443 字符、数字列碎成两行小表)。所以先在「行」这一层探出表格区域,把落在表格
	// 里的行整条摘出散文分组,各自成一行块,交给下游 structureTableCells 重新组网格
	// (标签列作 tableCol=0)。非表格页探不到区域 → 摘出集为空 → 行为与从前逐字节
	// 一致,不影响任何非表格版面。
	// 5.0 (联网校验 3384 p10): a reference list is never a table. Justified
	// entries leave aligned word gaps that the table detector reads as columns
	// and split entry 36 into nine cells. The page is a reference list when an
	// earlier page started the references, or when its own lines say so.
	const lineTexts = lines.map(lineText);
	// 5.0 全篇样式 (校验 r22): lines repeated at one spot across the document.
	// A sidebar nav item "References" (3165, every page) is not this page's heading.
	const furnitureSet = new Set(options.furniture?.length ? lines.filter((l, i) => isFurnitureLine(options.furniture, lineTexts[i]!, l.rect)) : []);
	// 校验 r23 (3200): a book repeats "BIBLIOGRAPHY" as the running head of
	// every list page. Inside a reference range that started earlier, a heading
	// in the top margin is that running head, not a new list's heading.
	const runningListHead = (l: SpanLine): boolean => !!options.referencesAlreadyStarted && options.pageHeight > 0 && l.rect[1] > options.pageHeight * 0.9;
	const referenceHeadingHere = lineTexts.some((t, i) => REFERENCES_HEADINGS.test(t.trim()) && !furnitureSet.has(lines[i]!) && !runningListHead(lines[i]!));
	// Line texts carry superscript labels ("⁷S. Rathee") that raw items do not ("7", "S. Rathee").
	const referenceListByContent = !referenceHeadingHere && !REFERENCES_HEADING_HINT.test(pageRawText)
		&& (referenceText || looksLikeReferenceText(lineTexts.join(' '))) && looksLikeReferencePage(lineTexts);
	// 5.0 全篇样式: referencesAlreadyStarted now comes from the document's
	// reference ranges and ENDS with them, so a continuation page can skip table
	// detection too — before, it never ended and every table page after the
	// references would have lost its tables. Journal lines ("Int J Stroke 2012;
	// 17:18-29") no longer split off as "cells" that are not references.
	// Only when the page's own lines are entries (≥1/4 start one): a real table
	// on a page inside the reference range keeps its table detection.
	const entryLineShare = lineTexts.length ? lineTexts.filter(t => startsReferenceEntry(t) || startsUnnumberedEntry(t)).length / lineTexts.length : 0;
	const referencePageKnown = referenceListByContent || (!!options.referencesAlreadyStarted && !referenceHeadingHere && entryLineShare >= 0.25);
	const indexPage = !referencePageKnown && looksLikeIndexPage(lineTexts);
	// 校验 r23 (3200, a 774-page book: no document style): a list page headed by
	// its "BIBLIOGRAPHY" at the top is a list from top to bottom — its entry tails
	// ("2(5):270–305, 1996.") are not table cells.
	const headedListPage = options.pageHeight > 0 && looksLikeReferencePage(lineTexts)
		&& lines.some((l, i) => REFERENCES_HEADINGS.test(lineTexts[i]!.trim()) && l.rect[1] > options.pageHeight * 0.85);
	const tableLineIdx = referencePageKnown || indexPage || headedListPage
		? new Set<number>()
		: detectTableLineIndices(lines, options.pageHeight, Math.max(6, bodySize || 10), obstacles, options.panelAnchors);
	const proseLines = tableLineIdx.size ? lines.filter((_, i) => !tableLineIdx.has(i)) : lines;
	// After isolating numbered panels, order prose using prose columns, not
	// numeric table columns: a short paragraph tail must stay between its lines.
	if (options.panelAnchors?.length) {
		const proseBands = detectColumns(proseLines.map(l => l.rect), pageWidth, options.pageHeight);
		proseLines.sort((a, b) =>
			columnOf(a.rect, proseBands, pageWidth) - columnOf(b.rect, proseBands, pageWidth) || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]
		);
	}
	const gridRows = (options.grids ?? (options.grid ? [options.grid] : [])).map(g => gridRowBarriers(g, options.pageHeight));
	// 5.0 全篇样式 (校验 r22): page furniture is grouped on its own. Left in the
	// stream, a footer joined the column's last sentence (3036 "We compared the
	// Choi HK, Burns LC…"), the page number joined the first line (2852 "e345
	// when appropriate"), and a sidebar nav cut the body into line-long blocks
	// (3165 "Chapter Outline").
	const furnitureLines = furnitureSet.size ? proseLines.filter(l => furnitureSet.has(l)) : [];
	const streamLines = furnitureLines.length ? proseLines.filter(l => !furnitureSet.has(l)) : proseLines;
	const paragraphs = joinContactStacks(
		gridRows.reduce((groups, rows) => mergeGridCellStacks(groups, rows, gridRows), [
			...groupIntoParagraphs(
				streamLines,
				pageWidth,
				options.pageHeight,
				[...obstacles, ...(options.textRuleRectsPdf ?? []), ...(options.equationRectsPdf ?? [])],
				gridRows,
				{
					referencePage: referencePageKnown || (!!options.referencesAlreadyStarted && !referenceHeadingHere),
					// The heading line itself; with the document style, only on a page where a
					// reference range really starts (3332 p1 has a lone "References" line).
					referenceHeadingRect: referenceHeadingHere && options.referencesStartHere !== false
						? lines.find(l => REFERENCES_HEADINGS.test(lineText(l).trim()) && !furnitureSet.has(l) && !runningListHead(l))?.rect :
						undefined,
					paragraphIndent: options.paragraphIndent,
					bodyFontSize: options.bodyFontSize,
					indexPage,
					...(furnitureLines.length ? { medianLineWidth: medianLineWidthOf(proseLines) } : {})
				}
			),
			...groupIntoParagraphs(furnitureLines, pageWidth, options.pageHeight)
		])
	);

	// 5.0 第 5 步 (校验 r22, 2852 p50): a block inside a ruled table carries
	// that table's horizontal rules as layout barriers, so the region coalescer
	// never welds two cells of one column across a rule ("B-NR" + the knowledge
	// byte below it). Rules are given a 4pt band: a hairline would not count as
	// lying between two blocks.
	// Only the rules between rows, and only for a block wholly inside the table:
	// a caption or a table note beside a ruled frame is not cut by it.
	const gridRules: Rect[][] = gridRows.map(r => {
		const top = Math.max(...r.ys), bottom = Math.min(...r.ys);
		return r.ys.filter(y => y < top - 0.5 && y > bottom + 0.5).map(y => [r.left, y - 2, r.right, y + 2] as Rect);
	});
	const layoutBarriersFor = (rect: Rect): Pick<SourceBlock, 'layoutBarriersPdf'> => {
		const rules = gridRows.flatMap((r, i) => {
			const top = Math.max(...r.ys), bottom = Math.min(...r.ys);
			return rect[0] >= r.left - 1 && rect[2] <= r.right + 1 && rect[1] >= bottom - 1 && rect[3] <= top + 1 ? gridRules[i]! : [];
		});
		const all = [...(options.textRuleRectsPdf ?? []), ...rules];
		return all.length ? { layoutBarriersPdf: all.map(r => [...r] as Rect) } : {};
	};
	// Materialise, then repair anything still split mid-sentence.
	const bands = detectColumns(lines.map(l => l.rect), pageWidth, options.pageHeight);
	const draft = paragraphs.map((group) => {
		// joinLines de-hyphenates line-broken words (ional/est/sory residue) and
		// joins CJK without spaces, instead of the naive space-join that left the
		// broken-word fragments in the source text.
		const text = joinLines(group.map(lineText));
		let rect = group[0]!.rect;
		for (const l of group) {
			rect = union(rect, l.rect);
		}
		// Representative size = the MODE of the paragraph's line sizes, not the
		// first line's: line one may carry a drop cap, a superscript-heavy
		// span, or a heading-styled lead-in, and using it skewed the whole
		// block's translated type size.
		const repSize = dominantFontSize(group.map(l => l.fontSize)) || group[0]!.fontSize;
		const type = classify(text, repSize, bodySize, group.length, group.map(lineText), false, group.every(lineIsBold));
		// Body text is typeset at the MINIMUM of its own body cluster (drop
		// caps and superscripts excluded); headings keep the dominant size.
		const fontSize = (type === 'paragraph' || type === 'list' || type === 'caption')
			? (replacementFontSize(group.map(l => l.fontSize)) || repSize)
			: repSize;
		return { group, text, rect, column: columnOf(rect, bands, pageWidth), type, fontSize, gapAfter: undefined as number | undefined, isTableLine: false };
	}).filter(p => {
		const kept = p.text.length >= 2 ||
			(p.text.length === 1 &&
				gridList.some(g => columnOfX(g, (p.rect[0] + p.rect[2]) / 2) >= 0 && rowOfTop(g, options.pageHeight - (p.rect[1] + p.rect[3]) / 2) >= 0));
		if (!kept) noteDropped(p.group.flatMap(l => l.items), 'fragment');
		return kept;
	});
	// 5.1: a bold heading that wraps after a function word ("Diseases of the" /
	// "Biliary Tract", 3165) arrives as two short lines; rejoin them.
	for (let i = draft.length - 1; i > 0; i--) {
		const p = draft[i]!, prev = draft[i - 1]!;
		if (prev.type !== 'heading' || p.type !== 'heading' || !prev.group.every(lineIsBold) || !p.group.every(lineIsBold)) continue;
		if (!/\b(?:of|the|and|for|in|to|with|on|a|an|or|by|from)$/i.test(prev.text.trim()) || !linesShareColumn(prev.rect, p.rect)) continue;
		const size = prev.fontSize > 0 ? prev.fontSize : 10;
		const gap = prev.rect[1] - p.rect[3];
		if (gap > size * 1.2 || gap < -size * 0.5) continue;
		prev.group = [...prev.group, ...p.group];
		prev.text = joinLines(prev.group.map(lineText));
		prev.rect = union(prev.rect, p.rect);
		draft.splice(i, 1);
	}
	for (let i = 0; i < draft.length - 1; i++) {
		draft[i]!.gapAfter = draft[i]!.rect[1] - draft[i + 1]!.rect[3];
	}
	// 5.1: a short bold line under a line that has not finished its sentence is
	// a bold word in running text ("…either Mono+ or" / "Conv. CT.", 3225), not a
	// subheading — it stays a paragraph so the merge below can rejoin it.
	for (let i = 1; i < draft.length; i++) {
		const p = draft[i]!, prev = draft[i - 1]!;
		if (p.type !== 'heading' || !p.group.every(lineIsBold) || prev.type !== 'paragraph' && prev.type !== 'list') continue;
		const size = prev.fontSize > 0 ? prev.fontSize : 10;
		if (
			!/[.:!?)\]]$/.test(prev.text.trim()) && linesShareColumn(prev.rect, p.rect)
			&& prev.gapAfter !== undefined && prev.gapAfter <= size * 1.2 && prev.gapAfter >= -size * 0.5
		) p.type = 'paragraph';
	}

	// TRACE A12: a short bold line over text of its own size is a heading, at any
	// size — the back-matter heads of 2757 p7 ("Abbreviations", "Authors’
	// contributions", "Competing interests") are set at 7.5 pt over 7.5 pt notes,
	// below the 0.9 × body that the bold-heading rule in classify asks for.
	for (let i = 0; i + 1 < draft.length; i++) {
		const p = draft[i]!, next = draft[i + 1]!;
		if (p.type !== 'paragraph' || p.group.length !== 1 || !p.group.every(lineIsBold) || next.group.every(lineIsBold)) continue;
		const t = p.text.trim();
		if (t.length > 60 || !/^\p{Lu}/u.test(t) || /[.,;:]$/.test(t) || !/\p{L}{3}/u.test(t) || /\d/.test(t)) continue;
		// Not in the page's top or bottom margin, where a bold running head sits ("Instructions for Use", 3225).
		if (p.rect[1] < options.pageHeight * 0.08 || p.rect[3] > options.pageHeight * 0.92) continue;
		const size = p.fontSize > 0 ? p.fontSize : 10;
		if (Math.abs(next.fontSize - size) > size * 0.05 || !linesShareColumn(p.rect, next.rect)) continue;
		if (p.gapAfter === undefined || p.gapAfter > size * 1.5 || p.gapAfter < -size * 0.5) continue;
		// Not the end of a sentence carried from the line above.
		const prev = draft[i - 1];
		if (prev && linesShareColumn(prev.rect, p.rect) && prev.gapAfter !== undefined && prev.gapAfter <= size * 1.2 && !/[.:!?)\]]$/.test(prev.text.trim())) {
			continue;
		}
		p.type = 'heading';
	}

	// An index page keeps its one-entry-per-line paragraphs (校验 r23, 3200).
	const entryParagraph = (i: number): boolean => indexPage || draft[i]!.group.some(l => ENTRY_LINES.has(l));
	const merged = planMerges(draft).flatMap(indexes => indexes.some(entryParagraph) ? indexes.map(i => [i]) : [indexes]).flatMap(indexes => {
		const groups: number[][] = [];
		for (const index of indexes) {
			const last = groups[groups.length - 1];
			const isPageNumber = (i: number): boolean => draft[i]!.rect[3] < options.pageHeight * 0.1 && /^\d{1,4}$/.test(draft[i]!.text.trim());
			if (
				!last || isPageNumber(last[last.length - 1]!) || isPageNumber(index) ||
				semanticBoundary(draft[last[last.length - 1]!]!.text, draft[index]!.text)
				|| obstacleBetween(draft[last[last.length - 1]!]!.rect, draft[index]!.rect, options.textRuleRectsPdf ?? [])
				// 5.0 第 5 步 (校验 r22, 2852 p50): a table rule is a hard edge for the
				// continuation repair too. Paragraph grouping already stops at it, but this
				// merge rejoined what grouping kept apart — the section heading, recommendation
				// 1, its knowledge byte and recommendation 2, four cells, became one block.
				|| (gridRows.length > 0 && gridRowBetween(draft[last[last.length - 1]!]!.rect, draft[index]!.rect, gridRows))
			) groups.push([index]);
			else last.push(index);
		}
		return groups;
	}).map((indexes) => {
		const members = indexes.map(i => draft[i]!);
		const head = members[0]!;
		let rect = head.rect;
		let text = '';
		const group: SpanLine[] = [];
		for (const p of members) {
			rect = union(rect, p.rect);
			text = joinFragments(text, p.text);
			group.push(...p.group);
		}
		// A merge must re-derive its representative size from ALL member lines
		// — inheriting the head's alone re-introduces the first-line skew.
		const sizes = group.map(l => l.fontSize);
		const fontSize = (head.type === 'paragraph' || head.type === 'list' || head.type === 'caption')
			? (replacementFontSize(sizes) || head.fontSize)
			: (dominantFontSize(sizes) || head.fontSize);
		return { ...head, rect, text, group, fontSize };
	});

	// Caption label reunification. PDF.js frequently tears "Figure 6:" off
	// its caption text: the label alone classifies as a caption, and the
	// description behind it degrades to ordinary body text (translated and
	// re-flowed away from its figure) while the tiny English label survives
	// untouched. A bare label merges with the block that follows it in the
	// same column, and the union is a caption.
	for (let i = merged.length - 2; i >= 0; i--) {
		const label = merged[i]!;
		const rest = merged[i + 1]!;
		if (!isBareFigureLabel(label.text)) {
			continue;
		}
		const vGap = label.rect[1] - rest.rect[3];
		const hOverlap = Math.min(label.rect[2], rest.rect[2]) - Math.max(label.rect[0], rest.rect[0]);
		const em = Math.max(label.fontSize, 6);
		if (vGap > em * 1.6 || vGap < -em * 1.2 || hOverlap < -em) {
			continue;
		}
		const rect = union(label.rect, rest.rect);
		const group = [...label.group, ...rest.group];
		merged.splice(i, 2, {
			...label,
			rect,
			text: joinFragments(label.text, rest.text),
			group,
			type: 'caption',
			fontSize: replacementFontSize(group.map(l => l.fontSize)) || rest.fontSize
		});
	}

	// 标题折行合并 (2.6.0, radiology2023-p1 / booz2019-p1 实证): 大标题折成
	// 多行时,窄行被 columnOf 判进第 0 栏、全宽行判 -1,阅读序把它们隔开,
	// 每行成了独立 title 块分开翻译 —— 上半句与下半句各自无语境,中文里连
	// 不成一句。按【几何】不按数组邻接: 全部 title 块按页面自上而下排,
	// 同字号 (±10%)、竖向紧邻 (≤1.3em) 的链合并为一个块,文本按视觉行序拼接。
	{
		const titles = merged.map((p, i) => ({ p, i })).filter(x => x.p.type === 'title');
		if (titles.length >= 2) {
			const sorted = [...titles].sort((x, y) => y.p.rect[3] - x.p.rect[3]);
			const chains: typeof sorted[] = [];
			let chain = [sorted[0]!];
			for (let k = 1; k < sorted.length; k++) {
				const prev = chain[chain.length - 1]!.p;
				const next = sorted[k]!.p;
				const em = Math.max(prev.fontSize, 6);
				const gap = prev.rect[1] - next.rect[3];
				const sizeClose = Math.abs(prev.fontSize - next.fontSize) <= Math.max(prev.fontSize, next.fontSize) * 0.1;
				// Wrapped titles need vertical stacking or adjacent fragments of one line.
				// Larger table labels are also classified as titles: allowing a
				// negative full-line gap welded adjacent cells on the same row.
				const horizontalOverlap = Math.min(prev.rect[2], next.rect[2]) - Math.max(prev.rect[0], next.rect[0]);
				const stacked = next.rect[3] <= (prev.rect[1] + prev.rect[3]) / 2;
				const nextFirstLine = next.group.reduce((a, b) => a.rect[3] >= b.rect[3] ? a : b).rect;
				const sameLineAdjacent = prev.group.length === 1
					&& Math.abs(prev.rect[3] - nextFirstLine[3]) <= em * 0.2
					&& nextFirstLine[0] >= prev.rect[2] && nextFirstLine[0] - prev.rect[2] <= em * 0.75;
				if (sizeClose && (sameLineAdjacent || (stacked && horizontalOverlap > 0 && gap >= -em * 0.25 && gap <= em * 1.3))) {
					chain.push(sorted[k]!);
				}
				else {
					chains.push(chain);
					chain = [sorted[k]!];
				}
			}
			chains.push(chain);
			const remove = new Set<number>();
			for (const c of chains) {
				if (c.length < 2) {
					continue;
				}
				const head = c.reduce((x, y) => (x.i < y.i ? x : y));
				let rect = c[0]!.p.rect;
				let text = '';
				const group: SpanLine[] = [];
				for (const part of c) {
					rect = union(rect, part.p.rect);
					text = joinFragments(text, part.p.text);
					group.push(...part.p.group);
				}
				merged[head.i] = { ...head.p, rect, text, group };
				for (const part of c) {
					if (part.i !== head.i) {
						remove.add(part.i);
					}
				}
			}
			for (const i of [...remove].sort((x, y) => y - x)) {
				merged.splice(i, 1);
			}
		}
	}

	// Table lines rejoin here as one-line blocks (never through prose grouping,
	// planMerges or caption reunification), so structureTableCells sees a clean
	// per-cell grid — labels included — instead of a collapsed wall.
	const tableParas = [...tableLineIdx].sort((a, b) => a - b).map((i) => {
		const line = lines[i]!;
		const text = joinLines([lineText(line)]);
		const type = classify(text, line.fontSize, bodySize, 1, [lineText(line)], true);
		const fontSize = (type === 'paragraph' || type === 'list' || type === 'caption')
			? (replacementFontSize([line.fontSize]) || line.fontSize)
			: line.fontSize;
		return {
			group: [line],
			text,
			rect: line.rect,
			column: columnOf(line.rect, bands, pageWidth),
			type,
			fontSize,
			gapAfter: undefined as number | undefined,
			isTableLine: true
		};
	}).filter(p => p.text.length >= 1);

	// Content-detected pages mark references block by block (below): Medical
	// Physics prints its references as column footnotes on body pages, and a
	// page-wide flag would turn the Conclusion into a bibliography entry.
	let referencesStarted = !!options.referencesAlreadyStarted;
	// 字距拉开的标题 (2.7.2, 审核 C-2, jacc2020-p15 实证): "R E F E R E N C E S"
	// 由单字母 span 拼成,字号与正文同,分类落成 paragraph —— 只认 heading/title
	// 就永远认不出它。整块只有一行、且整行就是这个词时,类型不再是门槛。
	const isReferencesHeadingBlock = (p: { type: string; text: string; group: unknown[] }): boolean =>
		(p.type === 'heading' || p.type === 'title' || p.group.length === 1) && REFERENCES_HEADINGS.test(p.text)
		&& !(p.group as SpanLine[]).every(l => furnitureSet.has(l));
	// 分带页的标题矩形预扫 (2.7.2): merged 序是按带/栏排的,文献三栏里排在标题
	// 之前的块若只看"序后即文献"就漏掉 —— 先找出本页的文献标题,几何判定不依赖序。
	const referencesHeadingRect: Rect | undefined = merged.find(p => isReferencesHeadingBlock(p))?.rect;
	const referenceByGeometry = (rect: Rect, heading: Rect, stamp: (r: Rect) => number): boolean => {
		const bandOf = (r: Rect) => Math.floor(stamp(r) / 100);
		const headingBand = bandOf(heading);
		const band = bandOf(rect);
		// 校验 r23 (2845 p9): a heading sitting in the gap between the two-column
		// body and the three-column list belongs to no band (stamp -1); every body
		// block then compared as "a later band" and the Conclusion became a reference.
		// Then position decides: below the heading's top is the list.
		if (headingBand < 0 && band >= 0) return rect[3] <= heading[3] + 1;
		if (band !== headingBand) {
			return band > headingBand;
		}
		// 同带: 顶边 (PDF y 向上) 不高于标题顶边 → 在标题下方。
		return rect[3] <= heading[3] + 1;
	};
	// Column stamp (was MISSING on this path): without it every text-layer
	// block defaulted to column 0 downstream, so semantic modules ran straight
	// through the gutter and the same PDF extracted differently depending on
	// which extraction path won.
	// LINE rects, not merged paragraph rects: a page yields only a handful of
	// paragraphs — too few for the anti-weld coverage vote — and one paragraph
	// whose union rect overhangs the gutter re-welds two columns at the stamping
	// step even after line-level detection got them right (三栏首页回归).
	const columnBands = detectColumns(lines.map(l => l.rect), pageWidth, options.pageHeight);
	// 分带栏归属 (2.5.10): non-null only when the column count changes down the
	// page (2-col body over 3-col references). On every uniform page it is null
	// and the detectColumns/columnOf path below is used unchanged. Fed with the
	// PRE-SPLIT rows (glyph rects per baseline) — the banded gutter vote needs
	// the full-width rows, which the already-column-split `lines` no longer are.
	const bandedStamp = bandedColumnStamp(
		groupIntoRows(filteredItems).map(row => row.map(i => i.rect)),
		pageWidth,
		options.pageHeight,
		// 2.6.0 第二触发: detectColumns 已在上一行算出,把它认出的显著带数
		// 递进去 —— 表格格子把 x 投影焊成假单带时只有分带检测能救。
		columnBands.length
	);
	const stampColumn = (rect: Rect, isTableLine: boolean): number => bandedStamp && !isTableLine ? bandedStamp(rect) : columnOf(rect, columnBands, pageWidth);
	const blocks: SourceBlock[] = [];
	let order = 0;
	for (const p of [...merged, ...tableParas]) {
		let keepReason: PreserveReason | undefined;
		// Table-line blocks bypass the prose furniture filters: a detected table
		// cell is content, never a running head / metadata, and the numeric cells
		// that look furniture-ish must survive to be gridded. The REFERENCES
		// exclusion however applies to them too (1.2.2, 审核项): tableParas are
		// appended after the merged loop, so `referencesStarted` here is the
		// page's final state — on a references(-continuation) page the citation
		// years/numbers must not sneak back in as "table cells" when the user
		// excluded references. Edge case documented: a genuine table ABOVE a
		// same-page References heading is also skipped — it stays untranslated
		// in the original layout, which errs conservative.
		if (p.isTableLine) {
			if (referencesStarted && !options.includeReferences) {
				noteDropped(p.group.flatMap(l => l.items), 'reference-excluded');
				continue;
			}
		}
		else {
			// 图表说明豁免元数据过滤 (2.5.4, chen2023-p3 语料实证): 图 1 说明整段
			// 消失 —— 这篇的队列名就是医院名(「Huaian set = Affiliated Huaian
			// No. 1 People's Hospital of Nanjing Medical University set; PUMCH
			// set = Peking Union Medical College Hospital set」),looksLikeAffiliation
			// 数到 ≥2 个机构词 + ≥3 个逗号就判作者单位,连同全部缩写定义一起丢掉。
			// caption/table 这两个类型只由「Figure N/Table N」开头产生 —— 那是
			// 内容的自证,作者单位块永远不会这样起头,所以按 title/heading 一样豁免。
			const isFigureOrTableCaption = p.type === 'caption' || p.type === 'table';
			// 内容决策 (2.12.13):不再整块丢弃。标识保留并带原因,自然语言一律翻译。
			if (p.type !== 'title' && p.type !== 'heading' && !isFigureOrTableCaption) {
				const content = classifyContent(p.text, p.rect, pageWidth, { fontSize: p.fontSize, bodySize });
				if (content.decision === 'skip') {
					continue;
				}
				if (content.decision === 'preserve') {
					keepReason = content.reason;
				}
			}
			// Running heads and page-foot lines repeat the journal's furniture on
			// every page. Translating them is pure noise. `title` is exempt: on a
			// cover page with no masthead the paper's own title can sit inside the
			// band, and losing it is far worse than translating one running head.
			// 2.12.13:保留为 preserve('running-head') 而不是丢弃 —— 墨迹几何进遮挡物,摘要里看得见。
			if (
				isJournalFurniture(p.text, p.rect, options.pageHeight)
				|| p.type !== 'title' && !((p.type === 'heading' || /^\d/.test(p.text.trim())) && isSectionHeadingName(p.text)) &&
					isRunningHeadOrFoot(p.rect, options.pageHeight, p.group.length, p.text)
			) {
				keepReason = keepReason ?? 'running-head';
			}
			// 字距拉开的标题 (2.7.2, 审核 C-2, jacc2020-p15 实证): "R E F E R E N C E S"
			// 由单字母 span 拼成,字号与正文同,分类落成 paragraph —— 只认
			// heading/title 就永远认不出它。整块文本只有这一个词、且只有一行时,
			// 类型不再是门槛。
			if (isReferencesHeadingBlock(p)) {
				referencesStarted = true;
			}
		}
		// 不译参考文献时保留为 preserve 块 (2.0.8, 审核 P2-5),与 blockBuilder
		// 同规则: 墨迹几何要进 inkObstacles,丢弃即失明。
		// 分带页几何门 (2.7.2): jacc2020-p15 正文双栏在上、文献三栏在下,标题
		// 落在第 0 栏底部;正文第 1 栏在 merged 序里排在标题之后,却在页面上位于
		// 标题上方 —— 按"序后即文献"会把整栏正文冻成 preserve。分带页上:标题所在
		// 带内只有顶边不高于标题顶边的块算文献,后面的带整体算文献。均匀页不变。
		// 5.0 (校验 3358 p12 / 2757 p8): on a page that carries the References
		// heading, entries sitting in a column read BEFORE the heading (Radiology
		// side columns, BMC declarations above the list) were missed and the
		// coalescer welded "9." … "14." into one 1413-character block. A block
		// that itself starts like a numbered entry and carries a year is one.
		const entryByContent = (!!referencesHeadingRect || referenceListByContent) && !p.isTableLine
			&& (startsReferenceEntry(p.text) && /\b(?:19|20)\d{2}\b/.test(p.text) || referenceListByContent && looksLikeBibliographicFragment(p.text));
		const isRef = p.isTableLine ?
			false
			: entryByContent ?
			true
			: referencesHeadingRect && bandedStamp
			? referenceByGeometry(p.rect, referencesHeadingRect, bandedStamp)
			: referencesStarted;
		const preserveReference = isRef && !options.includeReferences && !REFERENCES_HEADINGS.test(p.text);
		const furnitureLine = furnitureSet.size && p.group.every(l => furnitureSet.has(l));
		const entry = !furnitureLine && (indexPage || p.group.some(l => ENTRY_LINES.has(l))) && !p.isTableLine;
		blocks.push({
			id: `page-${options.pageIndex}-block-${order}`,
			pageIndex: options.pageIndex,
			order,
			// TRACE A10: an entry of an abbreviation list or an index is a list item, not a paragraph.
			type: entry && p.type === 'paragraph' ? 'list' : p.type,
			sourceText: p.text,
			boundingBox: { x: p.rect[0], y: options.pageHeight - p.rect[3], width: p.rect[2] - p.rect[0], height: p.rect[3] - p.rect[1] },
			lineRectsPdf: p.group.map(l => [...l.rect] as Rect),
			...withSpanIds(lineSpanIds(p.group)),
			...layoutBarriersFor(p.rect),
			fontSize: p.fontSize,
			column: stampColumn(p.rect, !!p.isTableLine),
			isReference: isRef,
			// 5.0 (校验 r22): owned as furniture, so no shard pass absorbs "e345"
			// into the paragraph beneath it.
			...(furnitureSet.size && p.group.every(l => furnitureSet.has(l))
				? {
					sourceRegion: {
						id: `page-${options.pageIndex}-furniture-${order}`,
						kind: 'page-furniture' as const,
						boundsPdf: [...p.rect] as Rect,
						evidence: 'document-repeat' as const
					}
				}
				// 校验 r23 (3200 index, 3276 abbreviations): each list entry owns its
				// region, so the coalescer does not weld a column of entries into one block.
				: (indexPage || p.group.some(l => ENTRY_LINES.has(l))) && !p.isTableLine
				? {
					sourceRegion: {
						id: `page-${options.pageIndex}-entry-${order}`,
						kind: 'list-entry' as const,
						boundsPdf: [...p.rect] as Rect,
						evidence: 'column-geometry' as const
					}
				}
				: {}),
			...(preserveReference
				? { translationMode: 'preserve' as const, preserveReason: 'reference' }
				: keepReason
				? { translationMode: 'preserve' as const, preserveReason: keepReason }
				: (isIdentifierLabel(p.text) ? { translationMode: 'translate' as const } : {}))
		});
		order++;
	}
	markImageCaptions(blocks, captionRegions);
	return { blocks, referencesStarted };
}
