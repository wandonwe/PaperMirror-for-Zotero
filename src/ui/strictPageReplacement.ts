import { preserveCollapsedPlotPanels } from '../reader/compositePlotGuard';
import { createTextInkGuard, insetSideInk, insetTextInk, maxInkBleed, setInkBleed, tryInkBleed, type InkFailure } from './textInkBounds';
import { RenderMeasurementCache } from './measurementCache';
import { pageContentKey } from '../export/pageArchive';
/**
 * 严格原位替换 — the 整页对照 renderer.
 *
 * The reflow experiments are over for this mode: the page the reader sees is
 * the ORIGINAL page — same size, same figures, same table lines, same
 * background, same positions — with translated text written into exactly the
 * rectangles the source text occupied. Nothing moves, nothing grows, nothing
 * continues onto another sheet.
 *
 *   original page bitmap: kept 1:1
 *        ↓
 *   per-line masks over ONLY the text strokes being replaced
 *   (hard-clipped against real image rectangles — a mask may never touch a
 *   figure, whatever the extraction thought)
 *        ↓
 *   translation typeset INSIDE the source rectangle, fixed font size
 *   (the block's body-cluster minimum), leading/tracking compress ladder
 *        ↓
 *   still too long → the caller re-requests a COMPRESSED translation with a
 *   character budget; still too long after that → the block REVERTS to the
 *   original text (mask cleared) — never clipped, never overlapped
 *
 * pageFlow (planFlow/resolveOverlaps/packing/continuation) is NOT used here.
 * It remains in service of the 文章流 mode, where reflow is the point.
 */

import type { SourceBlock } from '../types/models';
import * as adapter from '../reader/zoteroReaderAdapter';
import { isMetadataBlock } from '../reader/metaFilter';
import { type Rect } from '../reader/paragraphHeuristics';
import * as logger from '../utils/logger';
import { detectTableRegions } from '../reader/tableGuard';
import { buildTableModel, buildTextTableModel, cellPreserveEvidence, type CellMember } from '../reader/tableStructure';
import {
	auditPlacedBoxes,
	violationStillPresent,
	boxNewlyViolates,
	planOverlapClips,
	imageSafeBox,
	imageSafeRegions,
	sourceFlowRegions,
	sourcePlacementFlow,
	flowText,
	type AuditBox,
	type AuditObstacles
} from './layoutSafety';
import { parseStyledSegments } from '../reader/styleRuns';
import { inkFor, localPaper, pixelBox, rectToPixels, samplePaper, type PixelBox } from './translatedPageView';
import { deviceSnapRatio, GUTTER_ATTR, GUTTER_PROPERTY, snapBoxInward, withLeftGutter } from './deviceSnap';
import { bodyAnchorPt, parseFactor } from './pageLayout';
import { getPref } from '../utils/prefs';
import { getString } from '../utils/l10n';
import { unplacedReason } from './unplacedTranslations';

const MODULE = 'strictPageReplacement';
const HTML_NS = 'http://www.w3.org/1999/xhtml';

const BITMAP_SCALE_MAX = 2;
const BITMAP_PIXEL_BUDGET = 3_200_000;

function bitmapScaleFor(widthPx: number, heightPx: number): number {
	const area = Math.max(1, widthPx * heightPx);
	return Math.max(1, Math.min(BITMAP_SCALE_MAX, Math.sqrt(BITMAP_PIXEL_BUDGET / area)));
}

/** A bounded binary-ink guard seeded by a proven painted marker segment.
 * No colour meaning is inferred. Unknown/connected/edge-clipped evidence
 * remains original; the source bitmap is never edited or repainted. */
export function legendMarkerInkBounds(
	data: ArrayLike<number>,
	width: number,
	height: number,
	segment: [number, number, number, number],
	paper: readonly [number, number, number]
): PixelBox | null {
	if (
		!Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3 || width * height > 16384
		|| data.length < width * height * 4 || !segment.every(Number.isFinite) || !paper.every(Number.isFinite)
	) return null;
	const [ax, ay, bx, by] = segment, dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
	if (!(length > 0)) return null;
	const ink = (i: number): boolean =>
		Math.max(Math.abs((data[i * 4] ?? 255) - paper[0]), Math.abs((data[i * 4 + 1] ?? 255) - paper[1]), Math.abs((data[i * 4 + 2] ?? 255) - paper[2])) > 8;
	const seen = new Uint8Array(width * height), queue: number[] = [];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const t = Math.max(0, Math.min(1, ((x + .5 - ax) * dx + (y + .5 - ay) * dy) / length));
			if ((x + .5 - ax - t * dx) ** 2 + (y + .5 - ay - t * dy) ** 2 <= 1.25 ** 2 && ink(y * width + x)) {
				const i = y * width + x;
				seen[i] = 1;
				queue.push(i);
			}
		}
	}
	if (!queue.length) return null;
	let left = width, top = height, right = 0, bottom = 0;
	for (let at = 0; at < queue.length; at++) {
		const i = queue[at]!, x = i % width, y = Math.floor(i / width);
		if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return null;
		left = Math.min(left, x);
		top = Math.min(top, y);
		right = Math.max(right, x + 1);
		bottom = Math.max(bottom, y + 1);
		for (let yy = y - 1; yy <= y + 1; yy++) {
			for (let xx = x - 1; xx <= x + 1; xx++) {
				const next = yy * width + xx;
				if (!seen[next] && ink(next)) {
					seen[next] = 1;
					queue.push(next);
				}
			}
		}
	}
	return { left, top, width: right - left, height: bottom - top };
}

/** Complete glyph padding rounds OUTWARD on all four sides. Actual painted
 * marker pixels and other source lines bound the available whitespace. A
 * shortened band would leave original ink, so any conflict rejects the
 * complete entry instead of clipping one of its source glyph edges. */
export function legendMaskLineBox(
	line: PixelBox,
	owner: PixelBox,
	otherLines: readonly PixelBox[],
	pad: number,
	bitmapScale: number,
	pageHeight: number,
	markers: readonly PixelBox[],
	pageWidth: number
): PixelBox | null {
	const valid = (b: PixelBox): boolean => [b.left, b.top, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;
	if (
		!valid(line) || !valid(owner) || !Number.isFinite(pad) || pad < 0 || !Number.isFinite(bitmapScale) || bitmapScale <= 0
		|| !Number.isFinite(pageHeight) || pageHeight <= 0 || !Number.isFinite(pageWidth) || pageWidth <= 0 || !markers.length || markers.some(b => !valid(b))
		|| Math.floor((owner.left + owner.width) * bitmapScale) <= Math.ceil(owner.left * bitmapScale)
	) return null;
	const left = Math.max(0, Math.floor((line.left - pad) * bitmapScale)) / bitmapScale;
	const top = Math.max(0, Math.floor((line.top - pad) * bitmapScale)) / bitmapScale;
	const right = Math.min(Math.ceil((line.left + line.width + pad) * bitmapScale), Math.floor(pageWidth * bitmapScale)) / bitmapScale;
	const bottom = Math.min(Math.ceil((line.top + line.height + pad) * bitmapScale), Math.floor(pageHeight * bitmapScale)) / bitmapScale;
	if (right <= left || bottom <= top) return null;
	const intersects = (b: PixelBox): boolean =>
		Math.min(right, b.left + b.width) > Math.max(left, b.left) && Math.min(bottom, b.top + b.height) > Math.max(top, b.top);
	if (markers.some(intersects)) return null;
	let minLeft = 0, minTop = 0, maxRight = pageWidth, maxBottom = pageHeight;
	for (const other of otherLines.filter(valid)) {
		const otherRight = other.left + other.width,
			otherBottom = other.top + other.height,
			lineRight = line.left + line.width,
			lineBottom = line.top + line.height;
		if (Math.min(right, otherRight) > Math.max(left, other.left)) {
			if (otherBottom <= line.top) minTop = Math.max(minTop, (otherBottom + line.top) / 2);
			else if (other.top >= lineBottom) maxBottom = Math.min(maxBottom, (lineBottom + other.top) / 2);
			else if (intersects(other)) return null;
		}
		if (Math.min(bottom, otherBottom) > Math.max(top, other.top)) {
			if (otherRight <= line.left) minLeft = Math.max(minLeft, (otherRight + line.left) / 2);
			else if (other.left >= lineRight) maxRight = Math.min(maxRight, (lineRight + other.left) / 2);
			else if (intersects(other)) return null;
		}
	}
	if (
		left < Math.ceil(minLeft * bitmapScale) / bitmapScale || top < Math.ceil(minTop * bitmapScale) / bitmapScale
		|| right > Math.floor(maxRight * bitmapScale) / bitmapScale || bottom > Math.floor(maxBottom * bitmapScale) / bitmapScale
	) return null;
	return { left, top, width: right - left, height: bottom - top };
}

/** The leading/tracking compress ladder. The FONT SIZE never changes here. */
const STRICT_LADDER: { lineHeight: number; letterSpacingEm: number }[] = [
	{ lineHeight: 1.42, letterSpacingEm: 0 },
	{ lineHeight: 1.32, letterSpacingEm: 0 },
	{ lineHeight: 1.24, letterSpacingEm: -0.01 },
	{ lineHeight: 1.18, letterSpacingEm: -0.02 },
	{ lineHeight: 1.14, letterSpacingEm: -0.02 }
];

/** Never tighten a line below the source's own leading, nor below this floor. */
const LINE_HEIGHT_FLOOR = 1.0;

/**
 * The fit ladder for ONE block: the shared ladder, but never looser at the
 * bottom than the block's OWN original line spacing. A one-line heading whose
 * source rectangle is barely taller than its glyphs has a natural leading near
 * 1.0, so it gets a 1.0 step it can actually pass; a body paragraph set at 1.3
 * never has its lines crushed below 1.3. This is "match the original leading",
 * not "force everything to a fixed 1.14".
 */
/** 内容相同(忽略大小写、标点、空白)= 回声;与 translationManager 的判据一致。 */
export function isEcho(source: string, translated: string): boolean {
	const norm = (x: string): string => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
	const a = norm(source);
	return a.length > 0 && a === norm(translated);
}

export function ladderFor(minLineHeight: number): { lineHeight: number; letterSpacingEm: number }[] {
	const floor = Math.max(LINE_HEIGHT_FLOOR, Math.min(1.42, minLineHeight));
	const steps = STRICT_LADDER.map(s => ({ lineHeight: Math.max(floor, s.lineHeight), letterSpacingEm: s.letterSpacingEm })).filter((s, i, a) =>
		i === 0 || s.lineHeight !== a[i - 1]!.lineHeight
	);
	if (steps[steps.length - 1]!.lineHeight > floor) {
		steps.push({ lineHeight: floor, letterSpacingEm: -0.02 });
	}
	return steps;
}

/**
 * 6.0 acceptance (2699 p9 "动态CTP"): a box one line tall — its height about
 * the font size — passed the ladder at its first, loosest step (1.24): the
 * line box overhangs the block by a fifth of an em, the measured overflow
 * stays inside the height slack, and the glyph bottoms were cut (23 px).
 * For such a box the steps whose line fits inside it come first, loosest of
 * those first; the others follow in their usual order.
 */
export function oneLineFirst(
	steps: readonly { lineHeight: number; letterSpacingEm: number }[],
	boxHeight: number,
	fontPx: number
): { lineHeight: number; letterSpacingEm: number }[] {
	if (fontPx <= 0 || boxHeight > fontPx * 1.3) return [...steps];
	const inside = steps.filter(s => s.lineHeight * fontPx <= boxHeight + 0.5);
	if (inside.length === steps.length) return [...steps];
	// One line has no spacing between lines to keep: when even the block's own
	// floor overhangs the box, a line exactly as tall as the box (never under 1.0) leads.
	const lead = inside.length ? inside : [{ lineHeight: Math.max(LINE_HEIGHT_FLOOR, Math.round((boxHeight / fontPx) * 100) / 100), letterSpacingEm: 0 }];
	return [...lead, ...steps.filter(s => !inside.includes(s))];
}

/**
 * A line set sideways in a box one line thick, tried last: a font box taller than the em sets the ink low in
 * the line (3386 p9: 0.7 px free above it, 0.25 px past the box below), and a line height under 1 lifts it
 * back to the middle. There is no second line to run into: two lines would not fit the box.
 */
const TURNED_LINE_STEPS = [0.96, 0.92, 0.88].map(lineHeight => ({ lineHeight, letterSpacingEm: 0 }));

/**
 * LAST-RESORT font shrink, tried only after the compress-and-retry rounds are
 * exhausted (or unavailable — the free engines ignore character budgets).
 * This is a deliberate, bounded deviation from the fixed-font-size rule:
 * a translation at 94%/88% of the body size is far better reading than one
 * that silently reverts to English. Floor 8.5px; below that we still revert.
 */
const SHRINK_STEPS = [0.94, 0.88];
/**
 * 孤立块第三档 (2.7.3, 审核 D-1): 标题/图题/表格单元格/微小单行块各自独立,
 * 缩到 82% 也不与正文比出大小差;正文流仍止于 0.88 (发花闸不动)。
 */
const SHRINK_STEPS_ISOLATED = [0.94, 0.88, 0.82];
/** 5.0: 正文段落「差一点」时的小幅缩字档位(见 pmShrinkFit 第 4 步)。 */
export const GENTLE_SHRINK_STEPS = [0.96, 0.92];
const GENTLE_SHRINK_TYPES = new Set(['paragraph', 'list']);
/** 墙钟 (2.7.0): 浏览器窗口有 performance,单测环境退回 Date.now。 */
const now = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
// PDF-point floor: screen pixels must shrink together with the page.
const SHRINK_FLOOR_PT = 8.5;

/**
 * 末位缩字是否允许作用于该块类型 (2.2.7, 计划 第三批 item7(b) · LO-3) — pure。
 *
 * 正文(paragraph/list)**不**参与单块末位缩字: 一段正文缩到 88% 而上下相邻段
 * 仍 100%,读起来就是「发花」(同栏正文忽大忽小)。正文只在**页内统一字号**下
 * 排版 —— 靠行距/字距梯子、无损扩边、压缩把它放进原字号盒,放不下就保留原文
 * (诚实计数,可「查看保留原文」),绝不单独缩它一块。独立元素(图题 caption、
 * 标题 heading/title)是孤立的,缩它自己不会与正文比出大小差,仍可末位缩字保住
 * 译文。表格单元格由独立表格模型渲染、根本不进这条 items 流水线,不受影响。
 */
/**
 * 放弃原因 (2.7.0, 审核 D-1) — 探针与诊断只带这个枚举串,永远没有文本。
 *  stage:
 *   expand-ink      扩边几何干净但压上未建模墨迹被否决 (LO-10),又不许缩字
 *   expand-geometry 扩边被几何预校验否决 (压图/压 preserve/越页)
 *   no-room         无处可扩 (邻近全被占),又不许缩字
 *   shrink-floor    缩字梯走到底 (0.88 或 8.5px 地板) 仍放不下
 *   compress        压缩重译轮次用尽后交给 pmRevert,未经缩字流程
 *   audit           几何安全复核回退后仍不适配
 *  overflow: 最后一次量测溢出的方向。
 */
export interface FitFailure {
	stage: 'expand-ink' | 'expand-geometry' | 'no-room' | 'shrink-floor' | 'compress' | 'audit';
	overflow?: 'width' | 'height' | 'both' | 'none' | 'glyph-bounds';
	/**
	 * 缩字梯走到底时扩边曾被谁否决 (2.7.3): 'shrink-floor/none' 意味着地板
	 * 字号 + 扩边在几何上放得下、却被墨迹闸或几何预校验拦下 —— 没有这一位,
	 * 单元格的放弃全部报成 shrink-floor,扩边失败的真因被遮住。
	 */
	veto?: 'ink' | 'geometry';
}

/** Coarse legacy scroll-size diagnosis. Final placement also compares the
 * actual integer client/scroll widths via layoutWidthFits, without slack. */
export function fitOverflow(scrollW: number, scrollH: number, boxW: number, boxH: number): NonNullable<FitFailure['overflow']> {
	const w = scrollW > boxW + 1.5;
	const h = scrollH > boxH + 1.5;
	return w && h ? 'both' : w ? 'width' : h ? 'height' : 'none';
}

/** CSSOM clientWidth and scrollWidth are both integer layout widths, measured
 * before page rotation. Extra horizontal slack can hide real CJK strokes in a
 * narrow box (Bae p21: 5.633px box/clientWidth 6, scrollWidth 7, clipped 于).
 * This is a conservative fit check; it never enlarges the source rectangle. */
/** TRACE B2: the CSS writing mode that sets text the way a turned source runs. */
export function textTurnWritingMode(turn: 90 | 270): 'sideways-lr' | 'sideways-rl' {
	// 90: read bottom-to-top (turned counter-clockwise); 270: top-to-bottom.
	return turn === 90 ? 'sideways-lr' : 'sideways-rl';
}

export function layoutWidthFits(scrollWidth: number, clientWidth: number): boolean {
	return Number.isInteger(scrollWidth) && Number.isInteger(clientWidth) && scrollWidth >= 0 && clientWidth >= 0 && scrollWidth <= clientWidth;
}

/** 探针/诊断用的紧凑串: "expand-ink/width"。 */
export function fitFailureLabel(f: FitFailure | undefined): string {
	if (!f) {
		return 'unknown';
	}
	const base = f.overflow ? `${f.stage}/${f.overflow}` : f.stage;
	return f.veto ? `${base}+${f.veto}` : base;
}

export function allowsFontShrink(blockType: string, opts?: { isTableCell?: boolean; tinyLine?: boolean }): boolean {
	// 2.3.7 (基线 doc3 实证修正): 2.2.7 的「正文不缩字」把两类**孤立小盒**误伤了 ——
	// 探针显示 13px/9px 高的单行表格单元格与表单细行因禁缩只能整行放弃(一篇文档
	// abandoned 从个位数涨到 56)。它们不是正文流,各自缩字不会与相邻正文比出
	// 「发花」: ① 表格单元格(格间本就独立);② 微小单行块(标签/表行,单行盒
	// 行距梯子无从发力、扩边被下一行挡死,缩字是唯一救法)。两类放行缩字;
	// 真正文段(多行 paragraph/list)维持 2.2.7 的页内统一字号。
	if (opts?.isTableCell || opts?.tinyLine) {
		return true;
	}
	return blockType !== 'paragraph' && blockType !== 'list';
}

/**
 * LO-7 (2.4.0) 大标题「整体另置」的候选位置 — pure。
 *
 * 顺序即偏好: 正下方(标题与摘要/作者行之间通常有版式留白)优先,正上方次之。
 * 两端各留 2% 页高的安全边;放不进页面的候选直接不出。宽度沿用标题原盒宽
 * (展示型标题通常横贯版心),left 不动 —— 另置只在垂直向找空白。
 */
/**
 * LO-10 (2.4.6) 像素级墨迹判据 — pure,便于单测阈值。
 *
 * `data` 是 RGBA 扫描结果(canvas getImageData 的 data),`paper` 是纸色。
 * 按 stride 抽样(总点数约 ≤900),数出与纸色距离超过 `distance` 的点。
 * 两个门槛都要过:占比 > `minShare`,且绝对命中数 ≥ `minPoints`。
 *
 * 两档口径的由来:判「这块区域是不是空白」(另置)用 2%;抓「有没有一条细线」
 * (扩边)必须低得多 —— 一条 1px 分栏竖线在 100px 宽的条带里只占 1%,2% 必漏。
 * 低门槛带来的单点噪声由 `minPoints` 挡住。
 */
export function bitmapHasInk(
	data: ArrayLike<number>,
	width: number,
	height: number,
	paper: [number, number, number],
	opts: { minShare: number; minPoints: number; distance?: number }
): boolean {
	if (width <= 0 || height <= 0) {
		return false;
	}
	const distance = opts.distance ?? 48;
	const [pr, pg, pb] = paper;
	const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 900)));
	let inked = 0;
	let total = 0;
	for (let yy = 0; yy < height; yy += stride) {
		for (let xx = 0; xx < width; xx += stride) {
			const o = (yy * width + xx) * 4;
			total++;
			if (Math.abs((data[o] ?? 0) - pr) + Math.abs((data[o + 1] ?? 0) - pg) + Math.abs((data[o + 2] ?? 0) - pb) > distance) {
				inked++;
			}
		}
	}
	return total > 0 && inked >= opts.minPoints && inked / total > opts.minShare;
}

/**
 * LO-10 (2.4.6) 扩展新占的条带 — pure。
 *
 * 一次扩展可能同时向右和向下长。新占的地方是「扩展后盒 − 原盒」这个 L 形区域,
 * 拆成两条不重叠的矩形:右条(原高,右侧新增宽)、下条(**扩展后的全宽**,
 * 下方新增高)—— 下条取全宽才能覆盖 L 形的拐角,两条合起来恰好是那个 L,
 * 且互不重叠(右条只占原高范围)。
 *
 * 只返回**新增**部分:原盒底下是本块自己的原文,它会被遮罩盖掉,采样它只会
 * 得到假阳性。宽/高没长的方向不产出条带。
 */
export function expansionStrips(
	original: { left: number; top: number; width: number; height: number },
	expanded: { left: number; top: number; width: number; height: number },
	minSize = 1
): { left: number; top: number; width: number; height: number }[] {
	const strips: { left: number; top: number; width: number; height: number }[] = [];
	const grewRight = expanded.width - original.width;
	const grewDown = expanded.height - original.height;
	if (grewRight >= minSize) {
		strips.push({ left: original.left + original.width, top: original.top, width: grewRight, height: original.height });
	}
	if (grewDown >= minSize) {
		strips.push({ left: original.left, top: original.top + original.height, width: Math.max(original.width, expanded.width), height: grewDown });
	}
	return strips;
}

export function annexCandidateBoxes(
	original: { left: number; top: number; width: number; height: number },
	naturalHeight: number,
	pageHeight: number,
	gap = 6
): { left: number; top: number; width: number; height: number }[] {
	const out: { left: number; top: number; width: number; height: number }[] = [];
	for (const top of [original.top + original.height + gap, original.top - gap - naturalHeight]) {
		if (top < pageHeight * 0.02 || top + naturalHeight > pageHeight * 0.98) {
			continue;
		}
		out.push({ left: original.left, top, width: original.width, height: naturalHeight });
	}
	return out;
}

export interface StrictPageInput {
	blocks: SourceBlock[];
	translations: Map<string, string>;
	/**
	 * 5.2: the page's content key when `translations` carries display-only
	 * compressed texts — the key stays that of the full translations.
	 */
	contentKey?: string;
	pageIndex: number;
	render: adapter.PageRender;
	/** Real image rectangles (PDF user space) — hard no-mask/no-text zones. */
	imageRectsPdf?: [number, number, number, number][];
	/** 2.7.8: 用户不译词表 —— 表格短格 glossary 不译证据 (与抽取期同源)。 */
	noTranslate?: string[];
	/**
	 * 5.3: the page's translation is complete (not an incremental redraw). Only
	 * then are kept-original paragraphs marked: mid-translation, a paragraph
	 * without a translation yet is pending, not failed.
	 */
	final?: boolean;
}

export interface UnfitBlock {
	id: string;
	/** Rough CJK character capacity of the block's rectangle. */
	maxChars: number;
}

/** Honest placement accounting for one strict page (#6). */
export interface StrictPageStats {
	/** Blocks eligible for in-place replacement (had a translation + geometry). */
	replaceable: number;
	/** Revealed translated so far. */
	committed: number;
	/** Given up on — original kept because no fit was possible. */
	abandoned: number;
	/** Still being resolved (measuring / compress in flight). */
	pending: number;
	/** Table cells kept original BY DESIGN — data/numeric cells, cross-column
	 * fragments. Not a failure; not counted as kept-that-should-have-translated.
	 * (Committed text cells are counted in `committed`, like any other block, so
	 * they are never double-counted here.) */
	tableIntentional: number;
	/** Table cells that FAILED to translate/place — missing translation, no
	 * line rects (extraction error), or a cell that could not be placed. These
	 * ARE real failures and must count as kept. */
	tableFailed: number;
	/** Kept original because the box overlapped a real image. */
	imageExcluded: number;
	/** 0.2: paragraphs translated but left as printed (on a picture, in a table's area), each with a mark. */
	keptText?: number;
	/** The service returned no translation for these blocks. */
	untranslated: number;
	/** Below the min-size gate (tiny fragments). */
	tooSmall: number;
	/** LO-7 (2.4.0): 大标题原位放不下、译文整体另置成功的块数(已含在
	 * `committed` 里,单列仅供诊断观察另置策略的启用频率)。 */
	annexed: number;
	/** LO-10 (2.4.6): 因新占区域压上未建模墨迹而被否决的扩展次数(按次计)。
	 * 不是失败 —— 块回退原盒后继续走压缩/缩字/保留原文的既有流程。 */
	inkBlocked: number;
	/** 5.0: 靠小幅缩字(96%/92%)放回的正文段落数。 */
	gentleShrinks?: number;
	/** 排版量测累计耗时 ms (2.7.0, 审核 A-2): 所有 ladderFits 量测(含扩边、
	 *  缩字、几何复核里的重测)的墙钟之和;不含 API 等待与页面渲染。可选:
	 *  placementTally 等纯函数的合成 stats 不必带它。 */
	layoutMs?: number;
}

export interface StrictPageResult {
	element: HTMLElement;
	blocksPlaced: number;
	stats: StrictPageStats;
}

/** The honest per-page tally derived from raw stats, for the status capsule. */
export interface PlacementTally {
	/** Segments actually shown translated. */
	placed: number;
	/** Segments left in the source language because placement failed. */
	kept: number;
	/** placed + kept. */
	segTotal: number;
	/** 'partial' when anything was kept, else 'done'. */
	phase: 'done' | 'partial';
}

/**
 * Collapse raw strict stats into the capsule's honest tally with ONE 口径, no
 * double counting:
 *  - `committed` ALREADY includes table text cells that were placed (they are
 *    ordinary items), so `placed` is exactly `committed` — table cells are
 *    never added again on top.
 *  - Kept = real failures only: blocks that would not fit (abandoned), blocks
 *    the service never translated (untranslated), and table cells that failed
 *    to translate/place (tableFailed). Intentionally-kept content
 *    (`tableIntentional`, images, tiny fragments) is neither placed nor a
 *    failure, so "已完成" is shown only when nothing translatable was left in
 *    the source language.
 */
export function placementTally(s: StrictPageStats): PlacementTally {
	const placed = s.committed;
	const kept = s.abandoned + s.untranslated + s.tableFailed;
	const segTotal = placed + kept;
	return { placed, kept, segTotal, phase: kept > 0 ? 'partial' : 'done' };
}

/**
 * Rough capacity of a fixed rectangle in CJK characters at a fixed size —
 * the budget handed back to the translator for a compress-and-retry.
 */
export function estimateCjkCapacity(widthPx: number, heightPx: number, fontPx: number): number {
	if (widthPx <= 0 || heightPx <= 0 || fontPx <= 0) {
		return 8;
	}
	const cols = Math.floor(widthPx / fontPx);
	const rows = Math.floor(heightPx / (fontPx * 1.18));
	return Math.max(8, Math.floor(cols * rows * 0.95));
}

function intersectArea(a: PixelBox, b: PixelBox): number {
	const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
	const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
	return w > 0 && h > 0 ? w * h : 0;
}

/** Fraction of `box`'s area that lies inside `region`. */
function containedFraction(box: PixelBox, region: { left: number; top: number; width: number; height: number }): number {
	const area = box.width * box.height;
	return area > 0 ? intersectArea(box, region as PixelBox) / area : 0;
}

/**
 * Build the strict page. The returned element exposes:
 *   pmSettleStrict(): UnfitBlock[]  — idempotent measure pass
 *   pmRevert(ids): void             — clear masks + hide translations, so the
 *                                     original text shows for those blocks
 */
/**
 * Split a coalesced region's translated text back onto its source paragraph
 * groups, so each paragraph is placed in its OWN box rather than the region's
 * tall union box (which collapses a structured abstract to the top). Returns
 * one synthetic placement block per paragraph, or null to fall back to the
 * whole-region placement — the STRICT rule being: only split when the region
 * has ≥2 paragraph groups AND the translation splits on blank lines into
 * exactly that many non-empty parts. Any mismatch (the engine dropped the
 * `\n\n` breaks, merged, or split paragraphs) falls back, so this can only
 * ever improve placement, never regress it.
 */
export interface RegionParagraphPlacement {
	id: string;
	lineRectsPdf: [number, number, number, number][];
	fontSize?: number;
	text: string;
}

export function splitRegionForPlacement(block: SourceBlock, translation: string | undefined): RegionParagraphPlacement[] | null {
	const groups = block.regionParagraphs;
	if (!groups || groups.length < 2 || !translation) {
		return null;
	}
	// A group with no line rects can't be placed — bail rather than emit a
	// zero-area box that would silently swallow its paragraph.
	if (groups.some(g => !g.lineRectsPdf?.length)) {
		return null;
	}
	// Split on ANY run of newlines, not just blank lines: coalesceRegions joins
	// paragraph groups with "\n\n", but translation engines commonly normalise
	// that to a single "\n" — matching only "\n\n" silently fell back and left
	// the region collapsed. Within a group the text has no newlines (members are
	// joined with " "/""), so "\n+" partitions exactly at the group boundaries.
	const paras = translation.split(/\n+/).map(p => p.trim()).filter(Boolean);
	// 一坨(引擎把所有分段合成一段)无从拆分 → 回退整块放置(与旧行为一致)。
	if (paras.length < 2) {
		return null;
	}
	const G = groups.length;
	const P = paras.length;
	if (P === G) {
		// 段数相等: 一一对应,每段落进自己的组盒(最忠实)。
		return groups.map((g, i) => ({ id: `${block.id}::p${i}`, lineRectsPdf: g.lineRectsPdf!, fontSize: g.fontSize, text: paras[i]! }));
	}
	// 尽力对齐 (2.2.6, 计划 第三批 item7 · LO-2): 段数不等不再整块塌顶,而是把**多
	// 的一侧**按顺序均匀并入**少的一侧**,得到 K=min(P,G) 个盒子 —— 每盒都有文本、
	// 每段文本都落地、顺序不变、盒子几何覆盖原区域全部行矩形(不留空、不塌顶)。
	// K≥2 恒成立(此处 P≥2 且 G≥2)。「顺次映射 + 贪心合并」正是计划所述做法。
	const K = Math.min(P, G);
	// 把 n 个有序项切成 K 个连续、尽量均匀的桶 → 每桶 [start,end)。
	const bins = (n: number): [number, number][] => {
		const out: [number, number][] = [];
		let start = 0;
		for (let i = 0; i < K; i++) {
			const size = Math.floor(n / K) + (i < n % K ? 1 : 0);
			out.push([start, start + size]);
			start += size;
		}
		return out;
	};
	if (P > G) {
		// 译文比组多(引擎多切了段): 盒子=G 个组(几何不变),P 段按序并入 G 桶,
		// 桶内多段用空格接回一段。
		const pb = bins(P); // K === G 个桶
		return groups.map((g, i) => ({
			id: `${block.id}::p${i}`,
			lineRectsPdf: g.lineRectsPdf!,
			fontSize: g.fontSize,
			text: paras.slice(pb[i]![0], pb[i]![1]).join(' ')
		}));
	}
	// 译文比组少(引擎并了段): 合并 G 个组盒到 P 个(并集行矩形),与 P 段一一对应。
	const gb = bins(G); // K === P 个桶
	return paras.map((text, i) => {
		const [s, e] = gb[i]!;
		const merged = groups.slice(s, e);
		return { id: `${block.id}::p${i}`, lineRectsPdf: merged.flatMap(g => g.lineRectsPdf!), fontSize: merged[0]!.fontSize, text };
	});
}

/** Parse an `rgb(r,g,b)` / `rgba(...)` string into [r,g,b]; white on failure. */
function parseRgb(colour: string): [number, number, number] {
	const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(colour);
	return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [255, 255, 255];
}

export function buildStrictPage(doc: Document, input: StrictPageInput): StrictPageResult | null {
	const buildStartedAt = now();
	const render = input.render;
	const { viewportWidth, viewportHeight, scale } = render;
	if (viewportWidth <= 0 || viewportHeight <= 0) {
		return null;
	}
	const pageWidthPx = viewportWidth;
	const pageHeightPx = viewportHeight;
	const pxPerPoint = scale;
	const BITMAP_SCALE = bitmapScaleFor(pageWidthPx, pageHeightPx);

	const snapRatio = deviceSnapRatio(doc);
	const page = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
	page.setAttribute('data-pm-content-key', input.contentKey ?? pageContentKey(input.blocks, input.translations));
	page.className = 'pm-repage';
	page.setAttribute('data-pm-strict', 'true');
	page.setAttribute('data-pm-page', String(input.pageIndex));
	page.style.width = `${pageWidthPx}px`;
	page.style.height = `${pageHeightPx}px`; // NEVER changes

	// 5.3: persistent marks beside paragraphs that stay in the original (see keptMark).
	const markLayer = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
	markLayer.className = 'pm-repage-marks';
	const marks = new Map<string, HTMLElement>();
	const setKeptMark = (id: string, box: PixelBox | undefined, kind: KeptMarkKind | null, reason?: string): void => {
		marks.get(id)?.remove();
		marks.delete(id);
		if (!kind || !input.final || !box || box.width <= 0 || box.height <= 0) return;
		const mark = keptMark(doc, box, kind, reason);
		mark.setAttribute('data-pm-mark-for', id);
		markLayer.appendChild(mark);
		marks.set(id, mark);
	};

	// ---- 1. the original page, 1:1 -----------------------------------------
	const canvas = doc.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
	canvas.width = Math.max(1, Math.round(pageWidthPx * BITMAP_SCALE));
	canvas.height = Math.max(1, Math.round(pageHeightPx * BITMAP_SCALE));
	canvas.className = 'pm-repage-canvas';
	// willReadFrequently (2.1.7, 计划 PF-1): 底图被 localPaper(每块~12 点)/
	// samplePaper/pmProbe 高频 getImageData —— 声明后走 CPU 后端,免去每次
	// GPU→CPU 回读与管线冲刷。
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	let paper = 'rgb(255,255,255)';
	if (ctx) {
		ctx.fillStyle = paper;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		try {
			ctx.drawImage(render.canvas, 0, 0, render.canvas.width, render.canvas.height, 0, 0, canvas.width, canvas.height);
			paper = samplePaper(ctx, canvas.width, canvas.height);
		}
		catch (e) {
			logger.debug(MODULE, 'page bitmap copy failed; blank paper', e);
		}
	}
	page.appendChild(canvas);

	// ---- 2. what may be replaced -------------------------------------------
	// 表题进入替换流水线 (2.8.14, 真机第 9 页):
	//
	// `type === 'table'` 在整个代码库里**只在两处产生**(blockBuilder:415、
	// spanBlockBuilder:541),两处判的都是**表标题那一行** ——"Table 3: …"/
	// "表 3 …";tableGuard 也是照这个含义读它(isTableCaptionAnchor 拿它当
	// 标题锚)。表格**主体**的格子 type 是 paragraph,靠 tableRow / `-table-T-rR-cC`
	// 认(isTableCellBlock),从来不是 'table'。
	//
	// 所以旧的 `b.type !== 'table'` 挡掉的**只有表题**,一个表格主体也没挡到 ——
	// 而表题恰恰是图注一类、最该原位替换的东西。真机第 9 页整页只抽到"表题 +
	// 页脚"两块,两块都已有译文(state: translated),排版却是
	// `replaceable: 0, committed: 0` —— 表题在这里被无条件丢弃,用户看到的是
	// "这页一个字没译"。
	//
	const geometric = selectGeometricBlocks(preserveCollapsedPlotPanels(input.blocks));
	// Figure/table titles and captions already have their own source regions.
	// Do not reinterpret them as cells of a nearby frame during rendering.
	const tabular = geometric.filter(b =>
		b.type !== 'table' && b.type !== 'caption' && b.sourceRegion?.kind !== 'legend-item' && !b.figureLabel && !isTableCellBlock(b)
	);
	const translatable = geometric.filter(b => b.translationMode !== 'preserve');
	// Estimate the table detector's em from body/cell candidates, not captions.
	const bodySizes = tabular.filter(b => b.translationMode !== 'preserve').map(b => b.fontSize ?? 0).filter(s => s > 0).sort((a, b) => a - b);
	const bodyPt = bodySizes.length ? bodySizes[Math.floor(bodySizes.length / 2)]! : 10;
	// 页面基准字号 (role_min, 0.9.28 — 审核修正: the feature had landed on the
	// unused renderTranslatedPage path; THIS builder is what the split view
	// actually renders). Body blocks unify to the page's robust-minimum body
	// size so adjacent paragraphs never render at visibly different sizes;
	// headings/captions keep their own. 用户倍率 scales on top — the strict
	// measure gate still governs commit, so an over-scaled block simply fails
	// placement and stays original rather than overflowing.
	// 表格单元格不参与页面基准字号 (2.7.3, 审核 D-1, jacc2020 Table 1 页实证):
	// 单元格块的 type 也是 paragraph,一页 100 个 7pt 格 + 20 段 9.5pt 正文,
	// 中位数落在 7pt,整页正文被统一到表格字号 —— 正文明显比原文小。反过来
	// 单元格自己也被压成正文字号排进 7pt 高的格盒 (43/52 个放弃全是
	// shrink-floor/height)。两个方向都改: 基准只看正文块,单元格按自身字号。
	const anchorPt = bodyAnchorPt(bodyAnchorSizes(translatable));
	const fontFactor = parseFactor(getPref('fontSizeFactor', '1'));
	const lineFactor = parseFactor(getPref('lineHeightFactor', '1'), 0.9, 1.4);

	let imageBoxes: PixelBox[] = (input.imageRectsPdf ?? []).map(r => rectToPixels(r, render, 1)).filter(b => b.width > 8 && b.height > 8);
	const imageTextBoxes = new Map<string, PixelBox>();
	for (const block of geometric) {
		if (!block.imageTextRegionPdf || !ctx) continue;
		if (block.type !== 'caption' && !block.figureLabel) continue;
		const lines = ((block.lineRectsPdf ?? []) as Rect[]).map(r => rectToPixels(r, render, 1));
		// TRACE B1: a label inside a figure is placed only on plain paper — a margin
		// of half its size around the text must be clean; otherwise it stays original.
		const box = block.figureLabel ? labelHalo(pixelBox(block, render, 1), (block.fontSize ?? bodyPt) * pxPerPoint * 0.5) : pixelBox(block, render, 1);
		// Plain paper round the text is the paper the text itself sits on — a white
		// figure on a page painted dark by the reading theme (6.0 acceptance, 2757 p2).
		const ground = parseRgb(localPaper(ctx, pixelBox(block, render, 1), BITMAP_SCALE, paper));
		if (
			block.figureLabel
				? !labelBackgroundIsClear(ctx, box, lines, BITMAP_SCALE, ground)
				: !captionBackgroundIsClear(ctx, box, lines, BITMAP_SCALE, ground)
		) continue;
		imageTextBoxes.set(block.id, box);
		imageBoxes = imageBoxes.flatMap(image => imageSafeRegions(image, [box]));
	}

	const pxOf = new Map<string, PixelBox>();
	// GEOMETRIC, not translatable (1.0.3 卡死修复): preserve table cells are in
	// `geometric` and feed the table guard below — building pxOf from
	// `translatable` left their boxes undefined, and the first table page threw
	// inside detectTableRegions/containedFraction. The exception aborted
	// buildStrictPage, so 翻译 18/18 段 stood forever at 排版 0/18.
	for (const b of geometric) {
		pxOf.set(b.id, pixelBox(b, render, 1));
	}
	const blockById = new Map(geometric.map(b => [b.id, b]));

	// 墨迹遮挡物 (2.0.4, 审核 P2-14): isReference 的块被排除在 `geometric`
	// 之外(它们永不参与替换),但它们的原文墨迹仍在位图上。
	// 2.8.14: 表题从这份名单里移出,因为它现在**进** `geometric` 了 —— 排版
	// 失败的表题不会失去遮挡: 下面 geometryObstacles / pmGeometryAudit 的
	// `preserved` 本来就是"进了 geometric 却没成为 item 的块",自动接住它。
	// 边界扩展与几何审计此前对它们**失明**: 扩展可以把译文盒子长进参考文献或
	// 表格的原文里叠印,审计也看不见。它们以纯几何成员身份进入两处遮挡物列表
	// (expansionAllowance 的 blockers 与 pmGeometryAudit 的 preserved),
	// 绝不进入可替换集合。
	const inkObstacles: { id: string; box: PixelBox }[] = selectInkObstacleBlocks(input.blocks).map(b => ({ id: b.id, box: pixelBox(b, render, 1) }));

	const guard = detectTableRegions(
		tabular.map(b => ({ id: b.id, text: b.sourceText, type: b.type, box: pxOf.get(b.id)!, fontSize: b.fontSize, column: b.column })),
		Math.max(6, bodyPt * pxPerPoint)
	);

	// ---- 2a. table cell model ----------------------------------------------
	// For each detected region, infer the Row/Cell grid. Prose cells become
	// synthetic per-cell "blocks" that go through the SAME strict pipeline
	// (masked, measured, committed inside their own rectangle); data cells and
	// cross-column fragments stay original. `translationOf` resolves both real
	// block ids and synthetic cell ids.
	const cellTranslations = new Map<string, string>();
	const cellBlocks: SourceBlock[] = [];
	const consumedMemberIds = new Set<string>();
	let tableIntentional = 0;
	let tableFailed = 0;
	// 文本表区域接在种子区域之后编号 (2.6.0) —— 与 structureTableCells 的
	// 编号顺序一致,两端格 id 必须相同。
	const allGuardRegions = [...guard.regions.map(region => ({ region, text: false })), ...guard.textRegions.map(region => ({ region, text: true }))];
	// 2.7.8: 与 structureTableCells 同一份证据 (整页文本 + 用户词表),两端格
	// kind 必须一致,否则抽取期 preserve 的格在排版期会被当作缺译文的失败。
	const cellEvidence = cellPreserveEvidence(input.blocks.map(b => b.sourceText), input.noTranslate ?? []);
	allGuardRegions.forEach(({ region, text: isTextTable }, tableIndex) => {
		const members: CellMember[] = tabular.filter(b => containedFraction(pxOf.get(b.id)!, region) >= 0.5 && b.lineRectsPdf?.length).map(b => ({
			id: b.id,
			box: pxOf.get(b.id)!,
			text: b.sourceText,
			fontSize: b.fontSize
		}));
		if (!members.length) {
			return;
		}
		const model = isTextTable
			? buildTextTableModel(input.pageIndex, tableIndex, region, members, Math.max(6, bodyPt * pxPerPoint), cellEvidence)
			: buildTableModel(input.pageIndex, tableIndex, region, members, cellEvidence);
		for (const cell of model.cells) {
			for (const mid of cell.memberIds) {
				consumedMemberIds.add(mid); // handled here, not as a normal block
			}
			// A data / spanning cell stays original BY DESIGN (not a failure).
			if (cell.kind !== 'text') {
				tableIntentional += cell.memberIds.length;
				continue;
			}
			// Assemble the cell's translation from its members. 逐 member 兜底
			// (2.3.4, 第四批 item6 · LO-8): 任一 member 缺译不再把**整格**回退 ——
			// 有译文的 member 各自作为独立块放置(用自己的行矩形),只有真正缺译
			// 的 member 保留原文并计入 tableFailed。整格齐全时仍走整格路径(拼合
			// 译文进单元格盒,排版最好)。
			const parts = cell.memberIds.map(mid => input.translations.get(mid));
			if (parts.some(p => p === undefined || !p.trim())) {
				for (let mi = 0; mi < cell.memberIds.length; mi++) {
					const mid = cell.memberIds[mi]!;
					const text = parts[mi];
					const mb = blockById.get(mid);
					if (text === undefined || !text.trim() || !mb?.lineRectsPdf?.length) {
						tableFailed += 1; // 这个 member 缺译/缺几何 → 保留原文
						continue;
					}
					cellBlocks.push({
						id: mid, // 真实块 id: translationOf 直接命中 input.translations
						pageIndex: input.pageIndex,
						order: 0,
						type: 'paragraph',
						sourceText: mb.sourceText,
						lineRectsPdf: mb.lineRectsPdf,
						fontSize: mb.fontSize ?? bodyPt
					});
				}
				continue;
			}
			const lineRects: [number, number, number, number][] = [];
			const sizes: number[] = [];
			for (const mid of cell.memberIds) {
				const mb = blockById.get(mid);
				if (mb?.lineRectsPdf) {
					lineRects.push(...mb.lineRectsPdf);
				}
				if (mb?.fontSize) {
					sizes.push(mb.fontSize);
				}
			}
			if (!lineRects.length) {
				tableFailed += cell.memberIds.length; // extraction gave no line rects
				continue;
			}
			cellTranslations.set(cell.id, parts.join(''));
			cellBlocks.push({
				id: cell.id,
				pageIndex: input.pageIndex,
				order: 0,
				type: 'paragraph',
				sourceText: cell.text,
				lineRectsPdf: lineRects,
				fontSize: sizes.length ? sizes[Math.floor(sizes.length / 2)] : bodyPt
			});
			// NOT counted here: a committed text cell is counted in `committed`
			// at settle time, exactly like a paragraph — no double counting.
		}
	});

	// 段落拆分译文 (regionParagraphs): 每个合成段落块 id → 该段译文。
	const paraTranslations = new Map<string, string>();
	const translationOf = (id: string): string | undefined => paraTranslations.get(id) ?? cellTranslations.get(id) ?? input.translations.get(id);

	const replaceable: SourceBlock[] = [];
	// Placement accounting (#6): every translatable block is classified so the
	// page can be honest about what was NOT shown translated — never a silent
	// English block.
	let imageExcluded = 0;
	let untranslated = 0;
	let tooSmall = 0;
	// LO-7 (2.4.0): 展示型大标题原位放不下、改为「整体另置」成功的块数。
	// 另置块同时计入 committed(它确实显示了),这里单列供诊断观察。
	let annexed = 0;
	// LO-10 (2.4.6): 因新占条带上有**未建模墨迹**(分节横线/分栏竖线等)而被
	// 否决的扩展次数 —— 这些块本来会叠印上去且审计看不见。按次计,非按块。
	let inkBlocked = 0;
	let gentleShrinks = 0;
	// 排版量测累计耗时 (2.7.0, 审核 A-2): 只在 ladderFits 里累加。
	let layoutMs = 0;
	// 3.0.0:译了却没进排版的块,逐块记原因。以前 tooSmall / imageExcluded / tableIntentional
	// 只是计数,块级摘要里它们仍报 translated —— "请求花了钱、页面仍是英文"没人看得见。
	// 现在与放弃清单合并进 pmAbandoned,诊断联表后 state = unplaced + abandonReason。
	const skipped: AbandonedBlock[] = [];
	// 0.2: a paragraph translated but left as printed (it lies on a watermark, or in a table's area) is not a silent
	// one: marked like the others that stay, and counted for the reader.
	let keptText = 0;
	const keptProse = (block: SourceBlock, box: PixelBox | undefined, reason: string): void => {
		if ((block.type !== 'paragraph' && block.type !== 'list') || block.sourceText.length < 80) return;
		keptText++;
		setKeptMark(block.id, box, 'unfit', reason);
	};
	for (const block of translatable) {
		if (consumedMemberIds.has(block.id)) {
			continue; // owned by the table cell model (translated cell or kept original)
		}
		const text = input.translations.get(block.id);
		// 排版不再独立猜"这段值不值得翻" (2.12.12, 审核第 5 条的第一步):上游已经
		// 决定翻译并拿到了译文的块,这里只判"能不能安全放置"。没有译文的元数据块
		// 仍按"有意不译"计,不算漏译。
		if (text === undefined && isMetadataBlock(block.sourceText)) {
			continue; // running heads/DOIs — deliberately not translated
		}
		if (text === undefined || !text.trim()) {
			untranslated++; // service never returned this block
			setKeptMark(block.id, pxOf.get(block.id), 'failed');
			continue;
		}
		// 回声 = 原文即译文 (3.1.6, CAD-RADS p20/p21 "P1/P2/P3/P4" 实证): 验收允许标识
		// 原样返回,但拿它去替换原文毫无意义 —— CJK 字体里的拉丁字比原文宽,一个
		// 9pt 的标签在自己的盒里放不下,于是以 shrink-floor 放弃、计入未放回。原文
		// 已经在页上,它就是译文;不遮、不放、不算失败,诊断里记为 preserved/echo。
		if (isEcho(block.sourceText, text)) {
			skipped.push({ id: block.id, reason: 'echo' });
			continue;
		}
		// Extraction already assigned this cell. Never infer its structure again.
		if (isTableCellBlock(block) && block.boundingBox) {
			replaceable.push(block);
			continue;
		}
		if (guard.excluded.has(block.id)) {
			tableIntentional++;
			skipped.push({ id: block.id, reason: 'table-structure' });
			keptProse(block, pxOf.get(block.id), 'table-structure');
			continue; // protected table content the cell model didn't claim
		}
		const box = pxOf.get(block.id)!;
		// Size is a fit decision, not a content filter. Admit every nonempty box.
		if (box.width <= 0 || box.height <= 0) {
			tooSmall++;
			skipped.push({ id: block.id, reason: 'too-small' });
			continue;
		}
		// A body box overlapping a real image is an extraction error — the
		// "paragraph" is figure innards. Never mask, never replace.
		// 阈值 15%→2% (2.0.4, 审核 P2-15): 遮罩对图像是硬裁剪 (clearRect,
		// 交面积恒 0),但准入曾容忍 ≤15% 重叠 —— 容差带内的块照样 commit,
		// 遮罩盖不到图像部分的原文(英文透出),译文 div 却覆盖整个盒
		// (中文叠印图上)。准入与遮罩必须服从同一条规则。
		const area = box.width * box.height;
		// 按**行矩形**判压图,不按联合盒 (3.1.7, McCollough 2023 真机): 文字绕图排的段落,
		// 联合盒与横跨两栏的图框在角上重叠 10%,而没有一行文字碰到图 —— 三段整栏
		// 正文(809/877/1667 字符)整段被当成"图内文字"丢掉。遮罩本来就按行画、按图
		// 硬裁,准入也该按行:行面积落进图里的比例 >2% 才是图内文字。
		const lineBoxesPx = ((block.lineRectsPdf ?? []) as Rect[]).map(r => rectToPixels(r, render, 1));
		if (lineBoxesPx.length ? imageInkFraction(lineBoxesPx, imageBoxes) > 0.02 : overlapsImageInk(box, imageBoxes)) {
			imageExcluded++;
			skipped.push({ id: block.id, reason: 'image' });
			keptProse(block, box, 'image');
			continue;
		}
		// A block overlapping a detected table REGION that the cell model did
		// NOT turn into a cell (e.g. a paragraph the extractor stitched across
		// cells) stays original — never stamped in Chinese across the table.
		if (
			block.sourceRegion?.kind !== 'legend-item' && !block.figureLabel && area > 0 &&
			[...guard.regions, ...guard.textRegions].some(r => intersectArea(box, r as unknown as PixelBox) > area * 0.15)
		) {
			tableIntentional++;
			skipped.push({ id: block.id, reason: 'table-structure' });
			keptProse(block, box, 'table-structure');
			continue;
		}
		// 结构化区域按段落拆回各自的盒子 (审核: 封面摘要塌顶 / 标题空洞根因):
		// 合并后的区域(如整段四节摘要)若原是多个段落组,就把译文按 `\n\n` 拆开、
		// 每段放回自己的组盒;拆不齐(引擎丢了段落分隔)则整体回退到联合盒(旧行为)。
		const split = splitRegionForPlacement(block, text);
		if (split) {
			for (const p of split) {
				paraTranslations.set(p.id, p.text);
				replaceable.push({
					id: p.id,
					pageIndex: block.pageIndex,
					order: block.order,
					type: block.type,
					sourceText: block.sourceText,
					lineRectsPdf: p.lineRectsPdf,
					fontSize: p.fontSize ?? block.fontSize,
					column: block.column,
					sourceRegion: block.sourceRegion
				});
			}
			continue;
		}
		replaceable.push(block);
	}
	// Synthetic text-cell blocks join the replaceable set (they live inside
	// table regions, so they must bypass the region-overlap guard above).
	for (const cb of cellBlocks) {
		const box = pixelBox(cb, render, 1);
		// 门槛按 PDF 点 (3.1.7, 与 3.1.3 正文门槛同理): 20/9px ÷ 1.333 = 15/6.75pt,高度取 6pt。
		if (box.width < 15 * pxPerPoint || box.height < 6 * pxPerPoint) {
			tableFailed += 1; // a translatable cell too small to place
			continue;
		}
		// P2-15: 与上方同一条规则 —— 准入阈值对齐遮罩硬裁剪 (15%→2%)。
		if (overlapsImageInk(box, imageBoxes)) {
			tableFailed += 1; // a translatable cell overlapping an image
			continue;
		}
		replaceable.push(cb);
	}

	// ---- 3. per-line mask geometry (painted lazily, ONLY on commit) ---------
	// The mask starts EMPTY. A block's paper rectangle is painted over the
	// original strokes only at the moment the block is accepted (its
	// translation measured to fit). Until then the original English text shows
	// through untouched — so a block is never shown translated and then taken
	// away. This is the core of the "measure before commit" contract.
	const mask = doc.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
	mask.width = canvas.width;
	mask.height = canvas.height;
	mask.className = 'pm-repage-mask';
	const maskCtx = mask.getContext('2d', { willReadFrequently: true }); // 2.1.7 PF-1: pmProbe 采样
	const blockPaper = new Map<string, string>();
	const lineBoxesFor = new Map<string, PixelBox[]>();
	const lineColours = new WeakMap<PixelBox, string>();
	const unsafeLegendMasks = new Set<string>();
	const sourceMaskLines = geometric.flatMap(block =>
		((block.lineRectsPdf ?? []) as Rect[]).map(rect => ({ id: block.id, box: rectToPixels(rect, render, 1) }))
	);
	if (ctx) {
		const markerGuards = new Map<string, PixelBox | null>();
		for (const block of geometric.filter(b => b.sourceRegion?.kind === 'legend-item')) {
			let guard: PixelBox | null = null;
			const marker = block.sourceRegion?.markerPdf, first = block.lineRectsPdf?.[0], font = block.fontSize ?? 0;
			// Proof is checked in original PDF coordinates; the viewport segment
			// may become vertical or reverse direction after page rotation.
			if (
				Array.isArray(marker) && marker.length === 4 && Array.isArray(first) && first.length === 4 && first.every(Number.isFinite) &&
				marker.every(Number.isFinite) && marker[2] > marker[0] && marker[1] === marker[3]
				&& marker[2] - marker[0] >= font * .5 && marker[2] - marker[0] <= font * 2.75
				&& first[0] - marker[2] > 0 && first[0] - marker[2] <= font * .9
				&& marker[1] >= first[1] + font * .2 && marker[1] <= first[3] - font * .1
			) {
				try {
					const a = render.toViewport(marker[0], marker[1]), b = render.toViewport(marker[2], marker[3]);
					const margin = Math.max(2 / BITMAP_SCALE, font * pxPerPoint * .6);
					const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - margin) * BITMAP_SCALE));
					const y0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - margin) * BITMAP_SCALE));
					const x1 = Math.min(canvas.width, Math.ceil((Math.max(a[0], b[0]) + margin) * BITMAP_SCALE));
					const y1 = Math.min(canvas.height, Math.ceil((Math.max(a[1], b[1]) + margin) * BITMAP_SCALE));
					const width = x1 - x0, height = y1 - y0;
					if (width > 0 && height > 0 && width * height <= 16384) {
						const colour = localPaper(ctx, pixelBox(block, render, 1), BITMAP_SCALE, paper);
						const found = legendMarkerInkBounds(ctx.getImageData(x0, y0, width, height).data, width, height, [
							a[0] * BITMAP_SCALE - x0,
							a[1] * BITMAP_SCALE - y0,
							b[0] * BITMAP_SCALE - x0,
							b[1] * BITMAP_SCALE - y0
						], parseRgb(colour));
						if (found) {
							const box = {
								left: (x0 + found.left) / BITMAP_SCALE,
								top: (y0 + found.top) / BITMAP_SCALE,
								width: found.width / BITMAP_SCALE,
								height: found.height / BITMAP_SCALE
							};
							if (intersectArea(box, rectToPixels(first, render, 1)) === 0) guard = box;
						}
					}
				} catch { /* Missing/tainted or ambiguous raster evidence retains the entry. */ }
			}
			markerGuards.set(block.id, guard);
		}
		const paintedMarkers = [...markerGuards.values()].filter((box): box is PixelBox => box !== null);
		for (const block of replaceable) {
			const whole = pixelBox(block, render, 1);
			// Caption badges may be narrower than the outside sampling margin.
			// Sample their own region so a neighbouring pale title cannot win.
			const colour = localPaper(ctx, whole, BITMAP_SCALE, paper, block.sourceRegion?.kind === 'caption');
			blockPaper.set(block.id, colour);
			// Font-relative padding, not a fixed 2px: masks hug the strokes.
			const fontPx = Math.max(6, (block.fontSize ?? bodyPt) * pxPerPoint);
			const pad = Math.min(3, Math.max(1, fontPx * 0.08));
			const lines: PixelBox[] = [];
			for (const rect of block.lineRectsPdf as Rect[]) {
				const box = rectToPixels(rect, render, 1);
				if (block.sourceRegion?.kind === 'legend-item') {
					const line = markerGuards.get(block.id) ?
						legendMaskLineBox(
							box,
							whole,
							sourceMaskLines.filter(other => other.id !== block.id).map(other => other.box),
							pad,
							BITMAP_SCALE,
							pageHeightPx,
							paintedMarkers,
							pageWidthPx
						) :
						null;
					if (!line) {
						unsafeLegendMasks.add(block.id);
						lines.length = 0;
						break;
					}
					lines.push(line);
					lineColours.set(line, colour);
					continue;
				}
				// Table cells and labels embedded in an image retain their existing
				// owner-bound padding; marker-owned text was handled separately.
				const bounded = block.tableRectPdf || imageTextBoxes.has(block.id);
				const inset = block.tableRectPdf ? Math.min(pxPerPoint, whole.width / 4, whole.height / 4) : 0;
				let left = bounded ? Math.max(box.left - pad, whole.left + inset) : box.left - pad;
				let top = bounded ? Math.max(box.top - pad, whole.top + inset) : box.top - pad;
				let right = bounded ? Math.min(box.left + box.width + pad, whole.left + whole.width - inset) : box.left + box.width + pad;
				let bottom = bounded ? Math.min(box.top + box.height + pad, whole.top + whole.height - inset) : box.top + box.height + pad;
				if (right > left && bottom > top) {
					const line = { left, top, width: right - left, height: bottom - top };
					lines.push(line);
					lineColours.set(line, block.tableId ? localPaper(ctx, line, BITMAP_SCALE, colour, true) : colour);
				}
			}
			lineBoxesFor.set(block.id, lines);
		}
	}
	page.appendChild(mask);

	/**
	 * Paint one block's paper rectangle over its original strokes, then re-wipe
	 * every real image rectangle so the HARD RULE always holds:
	 * intersectionArea(mask, image) === 0. Idempotent.
	 */
	const paintMask = (id: string): void => {
		if (!maskCtx) {
			return;
		}
		const colour = blockPaper.get(id) ?? paper;
		maskCtx.fillStyle = colour;
		for (const line of lineBoxesFor.get(id) ?? []) {
			maskCtx.fillStyle = lineColours.get(line) ?? colour;
			maskCtx.fillRect(line.left * BITMAP_SCALE, line.top * BITMAP_SCALE, line.width * BITMAP_SCALE, line.height * BITMAP_SCALE);
		}
		for (const img of imageBoxes) {
			maskCtx.clearRect(img.left * BITMAP_SCALE, img.top * BITMAP_SCALE, img.width * BITMAP_SCALE, img.height * BITMAP_SCALE);
		}
	};
	const clearMask = (id: string): void => {
		for (const line of lineBoxesFor.get(id) ?? []) {
			maskCtx?.clearRect(line.left * BITMAP_SCALE, line.top * BITMAP_SCALE, line.width * BITMAP_SCALE, line.height * BITMAP_SCALE);
		}
	};

	const ink = inkFor(paper);
	page.style.setProperty('--pm-repage-ink', ink);
	page.style.setProperty('--pm-line-scale', String(lineFactor));
	page.style.background = paper;

	// ---- 4. translations at FIXED geometry ----------------------------------
	const textLayer = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
	textLayer.className = 'pm-repage-text';
	page.appendChild(textLayer);
	page.appendChild(markLayer); // 5.3: above the translations

	/**
	 * 样式化填充 (BabelDOC RichTextPlaceholder 思想, styleRuns.ts): 成对
	 * ⟦b⟧/⟦i⟧ 标记 → <b>/<i> 子元素。安全路径:createTextNode/createElement +
	 * textContent,绝不 innerHTML;解析失败整段回退纯文本。node.textContent
	 * 读取值 = 去标记后的正文,budgetFor 等长度测量自然正确。
	 */
	const styledMarkup = new WeakMap<HTMLElement, string>();
	const fillStyled = (node: HTMLElement, text: string): void => {
		styledMarkup.set(node, text);
		const segments = parseStyledSegments(text);
		if (segments.length === 1 && segments[0]!.style === null) {
			node.textContent = segments[0]!.text; // SAFE: text node
			return;
		}
		node.textContent = '';
		for (const seg of segments) {
			if (seg.style === null) {
				node.appendChild(doc.createTextNode(seg.text));
			}
			else {
				const el = doc.createElementNS(HTML_NS, seg.style) as HTMLElement;
				el.textContent = seg.text; // SAFE: text node
				node.appendChild(el);
			}
		}
	};

	interface StrictItem {
		bodyRegion?: PixelBox;
		id: string;
		node: HTMLElement;
		box: PixelBox;
		/** 构建时的原始盒(几何安全复核的"新增侵入"基准;扩展只改 box)。 */
		originalBox: PixelBox;
		fontPx: number;
		flowBoxes?: PixelBox[];
		/** The block's own original line spacing, as a line-height ratio. */
		minLineHeight: number;
		/** Shown (mask painted + node visible) after passing measurement. */
		committed: boolean;
		/** Gave up — stays original, never to be shown translated. */
		abandoned: boolean;
		/** 最近一次量测的溢出方向 (2.7.0)。 */
		lastOverflow?: NonNullable<FitFailure['overflow']>;
		inkFailure?: InkFailure & { flowIndex?: number };
		/** 最近一次末位适配失败的阶段 (2.7.0),pmRevert 据此定放弃原因。 */
		fitFailure?: FitFailure;
		/** 放弃原因 (2.7.0),仅放弃后有值。 */
		abandonReason?: FitFailure;
	}
	// 提取级盒重叠裁剪 (2.6.0, radiology2023 p4/p9 实证): L 形图注(首行横贯
	// 图宽、尾行只占左栏)的联合外接盒斜压进邻栏正文的盒里 —— 两块的【行
	// 矩形】互不相交,但译文 div 按外接盒铺排,注文译文直接叠印在未遮罩的
	// 正文原文上。几何审计的基准是"原始盒已有的重叠不追责",对这种提取级
	// 重叠天生失明。处置: 行级几乎无重叠而盒级重叠显著的可替换块对,把
	// 【自家行矩形基本不进重叠区】的一方沿损失最小的边裁掉重叠区 —— 遮罩
	// 按行矩形绘制不受影响,译文只是排进更诚实的盒子。
	const clippedBox = planOverlapClips(
		replaceable.map(b => ({ id: b.id, box: pixelBox(b, render, 1), lineBoxes: ((b.lineRectsPdf ?? []) as Rect[]).map(r => rectToPixels(r, render, 1)) }))
	);
	if (clippedBox.size) {
		logger.debug(MODULE, `page ${input.pageIndex + 1}: clipped ${clippedBox.size} extraction-born box overlap(s)`);
	}
	// Compute source occupancy once per page, not once per neighbour per block.
	const sourceOccupancy = new Map(geometric.map(b => {
		const bands = !isTableCellBlock(b)
			? (b.regionParagraphs?.length ? b.regionParagraphs : [{ lineRectsPdf: b.lineRectsPdf ?? [], fontSize: b.fontSize }]).flatMap(group =>
				sourceFlowRegions(group.lineRectsPdf.map(r => rectToPixels(r, render, 1)), (group.fontSize ?? b.fontSize ?? bodyPt) * pxPerPoint)
			)
			: [];
		return [b.id, bands.length > 1 ? bands : [clippedBox.get(b.id) ?? pxOf.get(b.id)!].filter(Boolean)] as const;
	}));
	const items: StrictItem[] = [];
	const byId = new Map<string, StrictItem>();
	for (const block of replaceable) {
		if (unsafeLegendMasks.has(block.id)) {
			skipped.push({ id: block.id, reason: 'legend-mask-boundary' });
			continue;
		}
		const candidate = isTableCellBlock(block) ? pixelBox(block, render, 1) : clippedBox.get(block.id) ?? pixelBox(block, render, 1);
		const inset = block.tableRectPdf ? Math.min(pxPerPoint, candidate.width / 4, candidate.height / 4) : 0;
		const region = { left: candidate.left + inset, top: candidate.top + inset, width: candidate.width - inset * 2, height: candidate.height - inset * 2 };
		const sourceBands = sourceFlowRegions(
			((block.lineRectsPdf ?? []) as Rect[]).map(r => rectToPixels(r, render, 1)),
			(block.fontSize ?? bodyPt) * pxPerPoint
		);
		const ownerId = block.id.split('::p')[0];
		// Reserve actual source bands instead of empty corners of a wrapped block.
		// Final placed-box auditing still checks every rendered translation.
		const obstacles = [...imageBoxes, ...geometric.filter(b => b.id !== ownerId).flatMap(b => sourceOccupancy.get(b.id) ?? [])];
		// Unequal line lengths alone do not require narrow strips. A left-aligned,
		// unobstructed block can use its complete rectangle without shrinking.
		// A clipped bounding rectangle may retain only the wide foot of an
		// L-shaped paragraph. It cannot replace bands outside that rectangle.
		const fullSourceBox = pixelBox(block, render, 1);
		// TRACE 6.0 (iOS M0.5): edges on whole device pixels where the page asks for it (deviceSnap.ts).
		const flowBoxes = !isTableCellBlock(block)
			? sourcePlacementFlow(region, sourceBands, obstacles, (block.fontSize ?? bodyPt) * pxPerPoint, 4 * pxPerPoint)?.map(b =>
				snapBoxInward(b, snapRatio)
			)
			: undefined;
		const unsnapped = flowBoxes ? fullSourceBox : imageSafeBox(region, imageBoxes);
		let box = unsnapped && snapBoxInward(unsnapped, snapRatio);
		// TRACE 6.0 (iOS M0.5): one device pixel of room left of the text on a
		// snapped page (deviceSnap.ts), the box and every flow piece alike.
		let gutter = false;
		if (box && snapRatio > 0 && !block.textTurn) {
			const wide = withLeftGutter(box, snapRatio), pieces = flowBoxes?.map(b => withLeftGutter(b, snapRatio));
			if (wide && !(pieces ?? []).some(b => !b)) {
				box = wide;
				if (flowBoxes && pieces) flowBoxes.splice(0, flowBoxes.length, ...(pieces as PixelBox[]));
				gutter = true;
			}
		}
		if (!box) {
			skipped.push({ id: block.id, reason: 'image' });
			imageExcluded++;
			continue;
		}
		const node = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
		node.className = 'pm-repage-block';
		if (flowBoxes) {
			node.setAttribute('data-pm-flow', 'true');
			node.style.pointerEvents = 'none';
		}
		node.setAttribute('data-pm-block', block.id);
		if (block.sourceRegion) node.setAttribute('data-pm-source-region', block.sourceRegion.id);
		node.setAttribute('data-pm-type', block.type);
		// 表格单元格标记 (2.3.7): 整格块与逐 member 兜底块的 id 都是
		// `…-table-T-rR-cC` 形;单元格可末位缩字(allowsFontShrink 豁免)。
		if (isTableCellBlock(block)) {
			node.setAttribute('data-pm-cell', 'true');
		}
		node.setAttribute('data-pm-page', String(block.pageIndex));
		// TRACE B2: a cell of a table printed sideways. The box stays the page's own
		// (tall and narrow); the text runs along it, the way the source does, so the
		// fit checks below measure line length against its height and the lines
		// against its width without any change.
		if (block.textTurn) {
			node.style.writingMode = textTurnWritingMode(block.textTurn);
			node.setAttribute('data-pm-text-turn', String(block.textTurn));
		}
		node.style.left = `${box.left}px`;
		node.style.top = `${box.top}px`;
		node.style.width = `${box.width}px`;
		if (gutter) {
			node.setAttribute(GUTTER_ATTR, '');
			node.style.setProperty(GUTTER_PROPERTY, `${1 / snapRatio}px`);
		}
		// FIXED height + hidden overflow: pure safety net — a block that
		// cannot pass the measure gate is never revealed at all.
		node.style.height = `${box.height}px`;
		node.style.overflow = 'hidden';
		// Hidden until accepted: laid out (so it is measurable) but invisible,
		// and — critically — its mask is NOT yet painted, so the original text
		// shows through. Acceptance flips visibility AND paints the mask together.
		node.style.visibility = 'hidden';
		// 页面基准字号只统一**同一档**的正文 (3.1.10, Mets 2013 p2 / CAD-RADS p1 真机):
		// bodyAnchorPt 的字号带是 [0.8, 1.25]×中位数,但这里此前把**所有**段落都统一到
		// 基准 —— 7pt 的作者单位脚注被排成 10pt(2039 字符的脚注放不下),反过来四条
		// 7pt 脚注把基准拉到 7 时,10pt 的正文整页缩成 7pt。字号在带外的块是另一种
		// 角色(脚注、表注、细则),保留自己的字号;带内的仍统一,免得相邻段落忽大忽小。
		const ownPt = block.fontSize ?? bodyPt;
		const inBand = anchorPt > 0 && ownPt >= anchorPt * 0.8 && ownPt <= anchorPt * 1.25;
		const rolePt =
			(block.type === 'paragraph' || block.type === 'list') && inBand && !isTableCellBlock(block) && block.sourceRegion?.kind !== 'legend-item' &&
				!block.figureLabel
				? anchorPt
				: ownPt;
		// Apply the readability floor in PDF points, then scale the whole page.
		const fontPx = Math.max(6, rolePt * fontFactor) * pxPerPoint;
		node.style.fontSize = `${fontPx.toFixed(2)}px`;
		const bg = blockPaper.get(block.id);
		if (bg) {
			node.style.color = inkFor(bg);
			node.style.setProperty('--pm-block-paper', bg);
		}
		if (block.type === 'heading' || block.type === 'title') {
			node.setAttribute('data-pm-strong', 'true');
		}
		fillStyled(node, translationOf(block.id)!); // SAFE: text nodes + b/i elements, never innerHTML
		// 单段操作提示 (2.3.3, 第四批 item5 · WF-6): 悬停既看原文,也自然发现
		// 双击解析 / 右键单段重译这两个隐藏交互。
		node.title = `${block.sourceText}\n\n${getString('papermirror-block-tip')}`;
		textLayer.appendChild(node);
		// The block's own original leading: the median gap between successive
		// source line tops, relative to the font. One-line blocks (headings)
		// fall back to how tall their rectangle is — so a tight heading gets a
		// tight, achievable line-height instead of the body default.
		const tops = ((block.lineRectsPdf ?? []) as Rect[]).map(r => rectToPixels(r, render, 1).top).sort((a, b) => a - b);
		let naturalRatio = box.height / fontPx;
		if (tops.length >= 2) {
			const gaps: number[] = [];
			for (let k = 1; k < tops.length; k++) {
				gaps.push(tops[k]! - tops[k - 1]!);
			}
			gaps.sort((a, b) => a - b);
			naturalRatio = gaps[Math.floor(gaps.length / 2)]! / fontPx;
		}
		const minLineHeight = Math.max(LINE_HEIGHT_FLOOR, Math.min(1.42, naturalRatio || 1.2));
		const item: StrictItem = {
			bodyRegion: block.sourceRegion?.kind === 'body-column' ? rectToPixels(block.sourceRegion.boundsPdf, render, 1) : undefined,
			id: block.id,
			node,
			flowBoxes,
			box,
			originalBox: { ...box },
			fontPx,
			minLineHeight,
			committed: false,
			abandoned: false
		};
		items.push(item);
		byId.set(block.id, item);
	}

	/** Font whitespace may exceed the source box, but visible glyphs may not.
	 * Keep the cheap scroll-size prefilter; the ink guard below rejects clipped
	 * CJK strokes/Latin descenders and lets the existing expansion ladder retry.
	 */
	const measurementCache = new RenderMeasurementCache();
	const textInkFits = createTextInkGuard(doc);
	const sideInset = new WeakSet<HTMLElement>();
	const heightSlack = (item: StrictItem): number => Math.max(1.5, item.fontPx * 0.35);
	/**
	 * Whether text of this size lies in the block's box. Across the lines the line box may overhang by the
	 * slack (what may be cut there is judged by the ink itself); along them not at all. Text set sideways
	 * has the two the other way round.
	 */
	const boxFits = (item: StrictItem, size: { width: number; height: number }): boolean =>
		item.node.hasAttribute('data-pm-text-turn')
			? size.width <= Math.round(item.box.width + heightSlack(item)) && layoutWidthFits(size.height, item.node.clientHeight)
			: size.height <= Math.round(item.box.height + heightSlack(item)) && layoutWidthFits(size.width, item.node.clientWidth);
	/**
	 * May a descender bleed of `px` go below `piece` (5.0)? The strip must be
	 * blank on the page bitmap (this block's own source lines excepted, they
	 * are masked), clear of figures and preserved ink, inside this block's
	 * column band, and above where a neighbouring block's first line can paint.
	 */
	const bleedStripFree = (item: StrictItem, piece: PixelBox, px: number): boolean => {
		const strip = { left: piece.left, top: piece.top + piece.height, width: piece.width, height: px };
		const hits = (b: PixelBox): boolean =>
			Math.min(strip.left + strip.width, b.left + b.width) - Math.max(strip.left, b.left) > 0.5
			&& Math.min(strip.top + strip.height, b.top + b.height) - Math.max(strip.top, b.top) > 0.01;
		if (imageBoxes.some(hits) || inkObstacles.some(o => hits(o.box))) return false;
		const room = (other: StrictItem, b: PixelBox): number =>
			Math.min(2, other.fontPx * (Math.max(0, (other.minLineHeight || 1) - 1) / 2 + 0.06)) + (b.top - strip.top);
		const inside = strip.top + strip.height <= item.box.top + item.box.height + 0.01;
		if (inside) {
			// Between this block's own lines (a flow piece above the next one;
			// 联网校验 2757 "94. Casanova F / , Adingupu"): the area is this
			// block's own and its source ink is masked or already there, so no
			// bitmap test — only keep clear of the next piece's first line.
			return !(item.flowBoxes ?? []).some(b => b.top > piece.top + 0.5 && hits(b) && px > room(item, b));
		}
		{
			// Into another block's box only within its top half-leading (plus
			// 0.06em, at most 2px): its first line's glyph ink starts below that.
			// Reference entries stacked without a gap miss by 0.5-2.5px exactly so.
			for (const other of items) {
				if (other === item || other.abandoned) continue;
				for (const b of other.flowBoxes ?? [other.box]) {
					if (!hits(b)) continue;
					if (px > room(other, b)) return false;
				}
			}
			if (geometric.some(b => !byId.has(b.id) && pxOf.get(b.id) && hits(pxOf.get(b.id)!))) return false;
			if (item.bodyRegion && strip.top + px > item.bodyRegion.top + item.bodyRegion.height + 0.01) return false;
			if (strip.top + px > canvas.height / BITMAP_SCALE) return false;
		}
		return !regionHasInk(strip, 0.005, 3, lineBoxesFor.get(item.id) ?? []);
	};

	/** Ladder-fit a hidden node; true when it fits its fixed rectangle. */
	const ladderFits = (item: StrictItem): boolean => {
		const t0 = now();
		try {
			const markup = styledMarkup.get(item.node) ?? item.node.textContent ?? '';
			const styledSegments = parseStyledSegments(markup);
			const fullText = styledSegments.map(s => s.text).join('');
			const fillSlice = (node: HTMLElement, start: number, length: number): void => {
				node.replaceChildren();
				let cursor = 0;
				for (const seg of styledSegments) {
					const a = Math.max(start, cursor), b = Math.min(start + length, cursor + seg.text.length);
					if (b > a) {
						const part = seg.text.slice(a - cursor, b - cursor);
						if (!seg.style) node.appendChild(doc.createTextNode(part));
						else {
							const el = doc.createElementNS(HTML_NS, seg.style);
							el.textContent = part;
							node.appendChild(el);
						}
					}
					cursor += seg.text.length;
				}
			};
			// A flowed block's pieces are one line each when its tallest piece is.
			const turnedLine = item.node.hasAttribute('data-pm-text-turn') && !item.flowBoxes && item.box.width <= item.fontPx * 1.3;
			for (const step of [
				...oneLineFirst(
					ladderFor(item.minLineHeight),
					// A block set sideways stacks its lines across the page: one line is as thick as the box is wide (3386 p9).
					item.flowBoxes
						? Math.max(...item.flowBoxes.map(b => b.height))
						: item.node.hasAttribute('data-pm-text-turn')
						? item.box.width
						: item.box.height,
					item.fontPx
				),
				...(turnedLine ? TURNED_LINE_STEPS : [])
			]) {
				item.node.style.lineHeight = String(step.lineHeight);
				item.node.style.letterSpacing = step.letterSpacingEm ? `${step.letterSpacingEm}em` : '';
				// A side inset belongs to one tested layout; never carry it to the next.
				if (sideInset.has(item.node)) {
					item.node.style.paddingLeft = '';
					item.node.style.paddingRight = '';
					sideInset.delete(item.node);
				}
				setInkBleed(item.node, 0);
				if (item.flowBoxes) {
					item.node.replaceChildren();
					const nodes = item.flowBoxes.map(b => {
						const child = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
						child.className = 'pm-flow-piece';
						child.style.pointerEvents = 'auto';
						if (item.node.hasAttribute(GUTTER_ATTR)) child.setAttribute(GUTTER_ATTR, '');
						Object.assign(child.style, {
							position: 'absolute',
							left: `${b.left - item.box.left}px`,
							top: `${b.top - item.box.top}px`,
							width: `${b.width}px`,
							height: `${b.height}px`,
							overflow: 'hidden'
						});
						item.node.appendChild(child);
						return child;
					});
					let glyphRejected = false;
					const fitPiece = (text: string, b: PixelBox, index: number, offset: number): boolean => {
						const child = nodes[index]!;
						fillSlice(child, offset, text.length);
						child.style.paddingTop = '';
						child.style.paddingLeft = '';
						child.style.paddingRight = '';
						child.style.boxSizing = 'border-box';
						const sizeFitsNow = () =>
							child.scrollHeight <= Math.round(b.height + heightSlack(item)) && layoutWidthFits(child.scrollWidth, child.clientWidth);
						const sizeFits = sizeFitsNow();
						let inkFits = sizeFits && textInkFits(child);
						if (sizeFits && !inkFits) {
							const failure = textInkFits.failure(child);
							if (failure) item.inkFailure = { ...failure, flowIndex: index };
							inkFits = insetTextInk(child, textInkFits, item.fontPx * 0.5, sizeFitsNow) ||
								insetSideInk(child, textInkFits, item.fontPx * 0.25, sizeFitsNow);
							// 5.0: a g/p/comma 1-3px below the piece — bleed into blank space below.
							// The last piece's bleed leaves the block, so the block's own clip opens too.
							const last = index === item.flowBoxes!.length - 1;
							// Between two of this block's own lines the bleed may use the
							// whole line gap (a one-line piece is exactly 1em tall: a g/p
							// reaches ~0.22em below it — 联网校验 2757 "94. Casanova F").
							const next = item.flowBoxes![index + 1];
							const lineGapMax = next && next.top > b.top + b.height
								? next.top - (b.top + b.height) + Math.min(2, item.fontPx * (Math.max(0, (item.minLineHeight || 1) - 1) / 2 + 0.06))
								: 0;
							if (!inkFits) {
								inkFits = tryInkBleed(
									child,
									textInkFits,
									item.fontPx,
									px => bleedStripFree(item, b, px),
									last ? [item.node] : [],
									Math.max(maxInkBleed(item.fontPx), lineGapMax) || undefined
								);
							}
						}
						if (sizeFits && !inkFits) glyphRejected = true;
						return inkFits;
					};
					const parts = flowText(fullText, item.flowBoxes, fitPiece);
					// Binary search can finish on a rejected candidate. Re-measure
					// the exact final slices and retain only their tested inset.
					if (parts) {
						let offset = 0;
						const valid = parts.every((text, i) => {
							const ok = fitPiece(text, item.flowBoxes![i]!, i, offset);
							offset += text.length;
							return ok;
						});
						if (valid) {
							item.lastOverflow = 'none';
							return true;
						}
					}
					fillStyled(item.node, markup);
					item.lastOverflow = glyphRejected ? 'glyph-bounds' : 'height';
					continue;
				}
				// CSSOM scroll sizes are integers; compare in the same rounded units.
				const measured = measurementCache.measure(item.node, markup, () => ({ height: item.node.scrollHeight, width: item.node.scrollWidth }));
				if (boxFits(item, measured) && textInkFits(item.node)) {
					item.lastOverflow = 'none';
					return true;
				}
				const inkFailure = textInkFits.failure(item.node);
				if (inkFailure) item.inkFailure = inkFailure;
				// 5.0: only descenders reach below the box — bleed into blank space below it.
				if (
					inkFailure && inkFailure.bottomOverflow > 0 && !inkFailure.topOverflow && !inkFailure.leftOverflow && !inkFailure.rightOverflow
					&& boxFits(item, measured)
					&& tryInkBleed(item.node, textInkFits, item.fontPx, px => bleedStripFree(item, item.box, px))
				) {
					item.lastOverflow = 'none';
					return true;
				}
				// A glyph hanging over a side edge (a "j" starting a line): inset
				// that side inside the same rectangle and re-test everything.
				if (
					inkFailure && (inkFailure.leftOverflow || inkFailure.rightOverflow)
					&& boxFits(item, measured)
					&& insetSideInk(
						item.node,
						textInkFits,
						item.fontPx * 0.25,
						() => boxFits(item, { width: item.node.scrollWidth, height: item.node.scrollHeight })
					)
				) {
					sideInset.add(item.node);
					item.lastOverflow = 'none';
					return true;
				}
			}
			// 记下最后一档的溢出方向 (2.7.0): 放弃原因需要它。
			if (!item.flowBoxes) {
				item.lastOverflow = fitOverflow(item.node.scrollWidth, item.node.scrollHeight, item.box.width, item.box.height);
				if (!layoutWidthFits(item.node.scrollWidth, item.node.clientWidth)) {
					item.lastOverflow = item.lastOverflow === 'height' || item.lastOverflow === 'both' ? 'both' : 'width';
				}
				else if (item.lastOverflow === 'none' && !textInkFits(item.node)) item.lastOverflow = 'glyph-bounds';
			}
			return false;
		}
		finally {
			layoutMs += now() - t0;
		}
	};

	/** Reveal a measured-to-fit block: paint its mask, then show the node. */
	const commit = (item: StrictItem): void => {
		item.inkFailure = undefined;
		if (item.committed) {
			return;
		}
		paintMask(item.id);
		item.node.style.visibility = '';
		item.node.removeAttribute('data-pm-unfit');
		item.committed = true;
		setKeptMark(item.id, undefined, null);
	};

	const budgetFor = (item: StrictItem): number => {
		// 计入可用空白 (2.2.2, 计划 第三批 item3 · LO-6/API): 压缩预算按「原盒 +
		// 可安全扩进的邻近空白」算容量,而非仅原盒。否则模型被告知偏小的框、一
		// 上来就过度缩写(信息流失),而这页本可先无损扩边救回。扩边无损,预算据
		// 此放宽 —— 模型只需缩到「盒+空白」放得下,不必更狠。
		const grow = expansionAllowance(item);
		const capW = item.box.width + grow.right;
		const capH = item.box.height + grow.down;
		const estimate = item.flowBoxes
			? item.flowBoxes.reduce((sum, b) => sum + estimateCjkCapacity(b.width, b.height, item.fontPx), 0)
			: estimateCjkCapacity(capW, capH, item.fontPx);
		const textLen = (item.node.textContent ?? '').length;
		const sh = item.node.scrollHeight;
		// sh 在当前(较窄)盒宽下测得,对 capH 是保守高估 → 预算偏宽不偏窄,与
		// 「别过度缩写」同向;Math.min(estimate,…) 仍封顶。
		const measured = sh > capH && textLen > 0 ? Math.floor(textLen * (capH / sh) * 0.92) : estimate;
		return Math.max(8, Math.min(estimate, measured));
	};

	// ---- measurement pass ---------------------------------------------------
	// `commitFitting` is the whole point: when true (the FINAL, fonts-settled
	// pass) a block that measures to fit is revealed on the spot; a block that
	// does not is left hidden (original showing) and returned as unfit. When
	// false (a provisional pass on fallback-font metrics) NOTHING is revealed —
	// we never show a block we might have to take back.
	(page as HTMLElement & { pmSettleStrict?: (commitFitting: boolean) => UnfitBlock[] }).pmSettleStrict = (commitFitting: boolean): UnfitBlock[] => {
		const unfit: UnfitBlock[] = [];
		for (const item of items) {
			if (item.committed || item.abandoned) {
				continue;
			}
			const fits = ladderFits(item);
			if (fits && commitFitting) {
				commit(item);
			}
			else if (!fits) {
				unfit.push({ id: item.id, maxChars: budgetFor(item) });
			}
		}
		return unfit;
	};

	// ---- apply a compressed retry: patch text in place, measure, commit -----
	// The compressed translations replace the block text WITHOUT rebuilding the
	// page, so already-committed blocks never flicker. Blocks that now fit are
	// revealed; the rest come back as still-unfit.
	(page as HTMLElement & { pmApplyCompressed?: (m: Map<string, string>) => UnfitBlock[] }).pmApplyCompressed = (
		updates: Map<string, string>
	): UnfitBlock[] => {
		const still: UnfitBlock[] = [];
		for (const [id, text] of updates) {
			const item = byId.get(id);
			if (!item || item.committed || item.abandoned || !text.trim()) {
				continue;
			}
			fillStyled(item.node, text); // SAFE: text nodes + b/i elements
			if (ladderFits(item)) {
				commit(item);
			}
			else {
				still.push({ id, maxChars: budgetFor(item) });
			}
		}
		return still;
	};

	// ---- 边界扩展 (移植自 BabelDOC Typesetting「算法3」, funstory-ai/BabelDOC,
	// AGPL-3.0, docs/ImplementationDetails/Typesetting): 在缩字号之前,先测量
	// 块右侧/下方的实际空白并把盒子扩进去 —— "图 1 → Figure 1" 式越译越长的
	// 短标签与标题正是靠这一层救回,而不是被缩小或放弃。
	// 空白测量:对每个未适配块,取所有几何块盒 + 图形盒中与其在垂直向(右扩)
	// 或水平向(下扩)重叠者的最近边,留 3px 边距;右扩以版心 90% 为界
	// (BabelDOC 同),下扩以页高 95% 为界;各设温和上限防贪婪。
	const expansionAllowance = (item: StrictItem): { right: number; down: number } => {
		if (item.flowBoxes || imageTextBoxes.has(item.id) || (item.node.hasAttribute('data-pm-source-region') && !item.bodyRegion)) {
			return { right: 0, down: 0 };
		}
		// Split paragraphs must not collide with their own enclosing source box.
		// Reserve every sibling's current box instead, including pending text.
		const ownerId = item.id.split('::p')[0];
		const allowance = item.node.hasAttribute('data-pm-cell') ?
			{ right: 0, down: 0 } :
			computeExpansionAllowance(
				item.box,
				[
					...imageBoxes,
					...inkObstacles.map(o => o.box),
					...geometric.filter(b => b.id !== ownerId).map(b => pxOf.get(b.id)!).filter(Boolean),
					...items.filter(i => i.id !== item.id).flatMap(i => i.flowBoxes ?? [i.box])
				],
				canvas.width / BITMAP_SCALE,
				canvas.height / BITMAP_SCALE,
				item.fontPx,
				true
			);
		// Body paragraphs may use available space below, but never leave their
		// source column band. Captions and cells retain their stricter fixed box.
		if (item.bodyRegion) {
			allowance.down = Math.min(allowance.down, Math.max(0, item.bodyRegion.top + item.bodyRegion.height - item.box.top - item.box.height));
		}
		return allowance;
	};
	const applyBox = (item: StrictItem, width: number, height: number): void => {
		// Original horizontal extent is a hard layout constraint. Empty space
		// next to a paragraph may be a column gutter, not expansion capacity.
		width = Math.min(width, item.box.width);
		item.box = { ...item.box, width, height };
		item.node.style.width = `${width}px`;
		item.node.style.height = `${height}px`;
	};

	// ---- LO-10 (2.4.6): 未建模墨迹 —— 扩边前对底图采样 -------------------------
	// 扩边的避让清单只认**建模过**的东西:图形盒、preserve 墨迹、兄弟块盒。页面上
	// 还有一类墨迹从不进任何模型 —— 分节横线、分栏竖线、脚注分隔线、装饰边框。
	// 扩边对它们失明,译文盒长过去就是叠印;末端审计同样看不见,不会回退。
	// 2.4.0 的大标题另置已经证明「拿渲染底图当真相」这条路可行,这里把它推广到
	// 扩边路径:只采样**新增的那一条**(原盒底下是本块自己的原文,它会被遮罩,
	// 采样它只会得到假阳性),命中未建模墨迹即拒绝这次扩展,回退原盒。
	// 阈值比另置路径低得多:另置要判「这块区域是不是空白」,而这里要抓的是
	// **一条细线** —— 一条 1px 分栏竖线在 100px 宽的条带里只占 1%,用另置的 2%
	// 门槛必然漏掉。改为 0.5% 且至少 3 个采样点命中(挡住反锯齿单点噪声)。
	const INK_COLOUR_DISTANCE = 48;
	const paperRgb = parseRgb(paper);
	const regionHasInk = (b: PixelBox, minShare: number, minPoints: number, covered: PixelBox[] = []): boolean => {
		if (!ctx) {
			return false; // 无底图可采样时不否决 —— 交给 boxNewlyViolates 兜底
		}
		try {
			const [pr, pg, pb] = paperRgb;
			const x = Math.max(0, Math.round(b.left * BITMAP_SCALE));
			const y = Math.max(0, Math.round(b.top * BITMAP_SCALE));
			const w = Math.min(ctx.canvas.width - x, Math.round(b.width * BITMAP_SCALE));
			const h = Math.min(ctx.canvas.height - y, Math.round(b.height * BITMAP_SCALE));
			if (w <= 0 || h <= 0) {
				return true; // 出界当作有墨,让候选被拒
			}
			const data = ctx.getImageData(x, y, w, h).data;
			// Existing source-line masks already cover these pixels on commit.
			// Do not mistake the source's descenders/padding for NEW ink; never
			// exempt space outside the same block's actual mask rectangles.
			for (const r of covered) {
				const x0 = Math.max(0, Math.ceil(r.left * BITMAP_SCALE) - x);
				const x1 = Math.min(w, Math.floor((r.left + r.width) * BITMAP_SCALE) - x);
				const y0 = Math.max(0, Math.ceil(r.top * BITMAP_SCALE) - y);
				const y1 = Math.min(h, Math.floor((r.top + r.height) * BITMAP_SCALE) - y);
				for (let yy = y0; yy < y1; yy++) {
					for (let xx = x0; xx < x1; xx++) {
						const i = (yy * w + xx) * 4;
						data[i] = pr;
						data[i + 1] = pg;
						data[i + 2] = pb;
					}
				}
			}
			return bitmapHasInk(data, w, h, [pr, pg, pb], { minShare, minPoints, distance: INK_COLOUR_DISTANCE });
		}
		catch {
			return false; // 采样失败不否决(与探针同姿态),几何预校验仍在
		}
	};
	/** 另置路径的口径 (2.4.0 原样): 判「这块区域是不是空白」。 */
	const areaHasInk = (b: PixelBox): boolean => regionHasInk(b, 0.02, 1);
	/**
	 * 这次扩展新占的地方有未建模墨迹吗?只看**新增条带**,不看原盒。
	 * 任一条带命中即拒。
	 */
	const expansionHitsInk = (item: StrictItem): boolean =>
		expansionStrips(item.originalBox, item.box).some(strip => regionHasInk(strip, 0.005, 3, lineBoxesFor.get(item.id) ?? []));

	// ---- 提交前几何预校验 (2.2.3, 计划 第三批 item4 · 页面级原子提交) ----------
	// 与末端 pmGeometryAudit 同一套「新增侵入>容差」判据(boxNewlyViolates),但在
	// **揭示之前**核验:扩展后的块只有既适配、又不新压盖已提交块/图形/preserve/
	// 出界时才 commit。杜绝「显示了又被审计回退」的闪烁。非扩展块(盒==原盒)恒
	// 通过,首屏原字号揭示不受影响。preserve/图形遮挡物与审计、扩展避让共用一份。
	const geometryObstacles = (): AuditObstacles => ({
		images: imageBoxes,
		preserved: geometric.filter(b => !byId.has(b.id)).filter(b => !items.some(i => i.id.startsWith(`${b.id}::p`))).map(b => ({
			id: b.id,
			box: pxOf.get(b.id)!
		})).filter(p => !!p.box).concat(inkObstacles, items.filter(i => i.abandoned).map(i => ({ id: i.id, box: i.box })))
	});
	const violatesGeometry = (item: StrictItem): boolean =>
		(item.flowBoxes !== undefined
			&& auditPlacedBoxes(
				item.flowBoxes.map(box => ({ id: item.id, box, originalBox: { ...box, width: 0, height: 0 } })),
				{ images: [], preserved: [] },
				canvas.width / BITMAP_SCALE,
				canvas.height / BITMAP_SCALE
			).length > 0)
		|| (item.flowBoxes ?? [item.box]).some(box =>
			boxNewlyViolates(
				{ id: item.id, box, originalBox: item.flowBoxes ? { ...box, width: 0, height: 0 } : item.originalBox },
				items.filter(i => i.committed && !i.abandoned && i.id !== item.id).flatMap(i =>
					(i.flowBoxes ?? [i.box]).map(box => ({ id: i.id, box, originalBox: i.flowBoxes ? { ...box, width: 0, height: 0 } : i.originalBox }))
				),
				geometryObstacles(),
				canvas.width / BITMAP_SCALE,
				canvas.height / BITMAP_SCALE
			)
		);

	// ---- 无损扩边优先 (2.2.2, 计划 第三批 item3): 在**压缩/缩字之前**,只靠邻近
	// 安全空白(算法3,原字号、原文一字不动)把能救回的块救回 —— "图1→Figure 1"
	// 式越译越长的标签/标题正是这样无损放下,既不牺牲译文、也不费一次 API。
	// 适配即提交;不适配则**回退原盒**(让后续压缩/缩字从真实盒起算),返回仍未
	// 适配的 id。与 pmShrinkFit 的区别: 这里绝不缩字、绝不动到最小字号组合。
	(page as HTMLElement & { pmExpandFit?: (ids: string[]) => string[] }).pmExpandFit = (ids: string[]): string[] => {
		const still: string[] = [];
		for (const id of ids) {
			const item = byId.get(id);
			if (!item || item.committed || item.abandoned) {
				continue;
			}
			const original = { width: item.box.width, height: item.box.height };
			const grow = expansionAllowance(item);
			const expansions = verticalExpansionCandidates(original.width, original.height, grow.down, item.fontPx);
			let fits = false;
			for (const [w, h] of expansions) {
				applyBox(item, w, h);
				// 既适配、又不新压盖邻居/图形/preserve/出界 —— 提交前预校验 (item4);
				// 新占的条带还不能压上未建模墨迹(分节横线/分栏竖线,LO-10 2.4.6)。
				const clean = ladderFits(item) && !violatesGeometry(item);
				if (clean && !expansionHitsInk(item)) {
					fits = true;
					break;
				}
				if (clean) {
					inkBlocked++; // 几何干净、只输在未建模墨迹上
				}
			}
			if (fits) {
				commit(item);
			}
			else {
				applyBox(item, original.width, original.height); // 回退,预算/后续从原盒起算
				still.push(id);
			}
		}
		return still;
	};

	// ---- last-resort fit: 先扩边界(算法3),再缩字号(SHRINK_STEPS),最后
	// 底线组合(最小字号 + 最大扩展)——全失败才交还给放弃流程。
	// TRACE B2: a block set sideways (a turned table's caption or note) lays its
	// lines side by side across the page, so the room it needs is to its left or
	// right — the page margin beside a turned table — not below it. Try one to
	// three more line widths there, at the block's own size, over blank paper only.
	const widenTurned = (item: StrictItem): boolean => {
		if (!item.node.hasAttribute('data-pm-text-turn') || item.flowBoxes) return false;
		const original = { ...item.box };
		const line = item.fontPx * Math.max(1.2, item.minLineHeight || 1.2);
		const pageW = canvas.width / BITMAP_SCALE;
		// A fraction of a line first: a one-line note squeezed between the table
		// and the next note (3386 p9) only lacks the line's own leading.
		for (const k of [0.25, 0.5, 1, 2, 3]) {
			for (const side of ['both', 'right', 'left'] as const) {
				const add = k < 1 ? item.fontPx * k * 2 : line * k;
				const left = side === 'right' ? original.left : side === 'left' ? original.left - add : original.left - add / 2;
				const box = { ...original, left, width: original.width + add };
				if (box.left < 0 || box.left + box.width > pageW) continue;
				item.box = box;
				item.node.style.left = `${box.left}px`;
				item.node.style.width = `${box.width}px`;
				if (ladderFits(item) && !violatesGeometry(item) && !expansionHitsInk(item)) return true;
			}
		}
		// A short line (a note under the table) may instead run on along the page,
		// up or down, where the paper beside the table is blank.
		const pageH = canvas.height / BITMAP_SCALE;
		for (const share of [0.25, 0.5, 1]) {
			const add = original.height * share;
			for (const side of ['up', 'down'] as const) {
				const top = side === 'up' ? original.top - add : original.top;
				const box = { ...original, top, height: original.height + add };
				if (box.top < 0 || box.top + box.height > pageH) continue;
				item.box = box;
				item.node.style.left = `${box.left}px`;
				item.node.style.width = `${box.width}px`;
				item.node.style.top = `${box.top}px`;
				item.node.style.height = `${box.height}px`;
				if (ladderFits(item) && !violatesGeometry(item) && !expansionHitsInk(item)) return true;
			}
		}
		item.box = original;
		item.node.style.left = `${original.left}px`;
		item.node.style.width = `${original.width}px`;
		item.node.style.top = `${original.top}px`;
		item.node.style.height = `${original.height}px`;
		return false;
	};

	(page as HTMLElement & { pmShrinkFit?: (ids: string[]) => string[] }).pmShrinkFit = (ids: string[]): string[] => {
		const still: string[] = [];
		for (const id of ids) {
			const item = byId.get(id);
			if (!item || item.committed || item.abandoned) {
				continue;
			}
			if (widenTurned(item)) {
				commit(item);
				continue;
			}
			const original = { width: item.box.width, height: item.box.height };
			const grow = expansionAllowance(item);
			let fits = false;
			// 放弃原因记账 (2.7.0, 审核 D-1): 记下扩边为何没成 —— 墨迹闸、几何
			// 预校验、还是根本无处可扩;再看缩字是否被允许/是否走到地板。
			let inkVetoed = false;
			let geometryVetoed = false;
			// 1. 算法3: 原字号下的扩展阶梯 — 右扩(标签/标题) → 下扩(段落) → 双向。
			const expansions = verticalExpansionCandidates(original.width, original.height, grow.down, item.fontPx);
			for (const [w, h] of expansions) {
				applyBox(item, w, h);
				// 预校验 (item4) + 未建模墨迹闸 (LO-10 2.4.6)。三道检查分开记账
				// (2.7.5, 审核 P2): 容量不够时几何/墨迹根本没跑,不能记成 geometry。
				const verdict = expansionVerdict(item, ladderFits, violatesGeometry, expansionHitsInk);
				fits = verdict === 'fit';
				if (verdict === 'ink') {
					inkBlocked++;
					inkVetoed = true;
				}
				else if (verdict === 'geometry') {
					geometryVetoed = true;
				}
				if (fits) {
					break;
				}
			}
			// 正文不单独缩字 (2.2.7, item7(b)): 多行 paragraph/list 只靠扩边放置,
			// 放不下保留原文。2.3.7 豁免(基线 doc3 实证): 表格单元格与微小单行块
			// 是孤立小盒,缩字不发花,禁缩只会让它们整行放弃 —— 放行。
			const tinyLine = item.originalBox.height <= item.fontPx * 1.7 && (item.node.textContent ?? '').length <= 120;
			const canShrink = allowsFontShrink(item.node.getAttribute('data-pm-type') ?? '', { isTableCell: item.node.hasAttribute('data-pm-cell'), tinyLine });
			if (!fits && canShrink) {
				applyBox(item, original.width, original.height);
				// 2. 缩字梯子(原盒)。孤立块 (标题/图题/单元格/微小单行) 多一档
				// 0.82 (2.7.3, D-1);正文类型本就不进这条路。
				const steps = shrinkStepsFor(item.node.getAttribute('data-pm-type') ?? '', { isTableCell: item.node.hasAttribute('data-pm-cell'), tinyLine });
				const floor = Math.min(SHRINK_FLOOR_PT * pxPerPoint, item.fontPx * 0.82);
				for (const factor of steps) {
					const px = Math.max(floor, item.fontPx * factor);
					item.node.style.fontSize = `${px.toFixed(2)}px`;
					fits = ladderFits(item);
					if (fits || px <= floor) {
						break;
					}
				}
				// 3. 底线: 最小字号 + 扩展的组合。2.7.3: 不再只试"最大扩展"一种 ——
				// 右扩/下扩/双向按新占面积从小到大逐个试,小扩展不压墨迹时
				// 大扩展被否决也救得回来;每种同样预校验 (item4) + 墨迹闸 (LO-10)。
				if (!fits && expansions.length) {
					for (const [w, h] of orderExpansions(expansions)) {
						applyBox(item, w, h);
						const verdict = expansionVerdict(item, ladderFits, violatesGeometry, expansionHitsInk);
						fits = verdict === 'fit';
						if (verdict === 'ink') {
							inkVetoed = true;
						}
						else if (verdict === 'geometry') {
							geometryVetoed = true;
						}
						if (fits) {
							break;
						}
					}
				}
			}
			// 4. 正文「差一点」的小幅缩字 (5.0, 真机 Frontiers 一文: 数字密集的段落
			// 差 4px、窄栏段落只差 0.5–1.5px 字形下沿就整段留英文)。正文仍不做
			// 常规缩字;只在原盒里差不到一行、或只差字形出框时,缩到 96%/92%(只在原盒内,不扩边),
			// 肉眼几乎分不出与邻段的字号差。仍走同一套行距梯子与墨迹检查。
			if (!fits && !canShrink && GENTLE_SHRINK_TYPES.has(item.node.getAttribute('data-pm-type') ?? '')) {
				applyBox(item, original.width, original.height);
				ladderFits(item);
				const lineBox = item.fontPx * Math.max(1, item.minLineHeight || 1);
				const excess = item.flowBoxes ? Infinity : item.node.scrollHeight - item.box.height;
				const nearMiss = item.lastOverflow === 'glyph-bounds' || (item.lastOverflow === 'height' && excess <= lineBox * 1.05);
				const floor = SHRINK_FLOOR_PT * pxPerPoint;
				if (nearMiss) {
					for (const factor of GENTLE_SHRINK_STEPS) {
						const px = item.fontPx * factor;
						if (px < floor) break;
						item.node.style.fontSize = `${px.toFixed(2)}px`;
						fits = ladderFits(item);
						if (fits) break;
					}
					if (fits) {
						gentleShrinks++;
						item.node.setAttribute('data-pm-gentle-shrink', '1');
					}
				}
			}
			if (fits) {
				commit(item);
			}
			else {
				item.node.style.fontSize = `${item.fontPx.toFixed(2)}px`; // restore
				applyBox(item, original.width, original.height);
				item.fitFailure = {
					stage: canShrink ? 'shrink-floor' : inkVetoed ? 'expand-ink' : geometryVetoed ? 'expand-geometry' : 'no-room',
					overflow: item.lastOverflow,
					...(canShrink && (inkVetoed || geometryVetoed) ? { veto: inkVetoed ? 'ink' as const : 'geometry' as const } : {})
				};
				still.push(id);
			}
		}
		return still;
	};

	// ---- LO-7 (2.4.0, 计划 排版P2): 封面大标题「整体另置」---------------------
	// 展示型大标题 (type='title') 走完梯子/扩边/压缩/缩字仍放不下时,不再整块保留
	// 英文:原文**原样保留**(不画遮罩),译文以缩小字号另置到标题正下方(次选
	// 正上方)的空白处。安全面三层:①候选区先对**底图采样**——未建模墨迹(作者行、
	// 刊头、装饰线)一票否决,这是 LO-10 指出的扩边盲区,另置不允许有;②仍走
	// boxNewlyViolates 预校验(已提交块/图形/保护区/出界);③全部失败恢复原状,
	// 落回既有放弃流程。旋转刊名条在提取层就被排除,不进此路径。
	const ANNEX_FONT_STEPS = [0.72, 0.6, 0.5];
	const ANNEX_GAP = 6;
	const restoreOriginalBox = (item: StrictItem): void => {
		item.box = { ...item.originalBox };
		item.node.style.fontSize = `${item.fontPx.toFixed(2)}px`;
		item.node.style.left = `${item.originalBox.left}px`;
		item.node.style.top = `${item.originalBox.top}px`;
		item.node.style.width = `${item.originalBox.width}px`;
		item.node.style.height = `${item.originalBox.height}px`;
	};
	const tryAnnexTitle = (item: StrictItem): boolean => {
		// A flow container is positioned through its child bands. Moving only
		// the parent would leave geometry validation checking the old bands.
		if (item.flowBoxes !== undefined) return false;
		const pageH = canvas.height / BITMAP_SCALE;
		const ob = item.originalBox;
		item.node.style.letterSpacing = '';
		item.node.style.lineHeight = '1.3';
		for (const factor of ANNEX_FONT_STEPS) {
			const px = Math.max(9, item.fontPx * factor);
			item.node.style.fontSize = `${px.toFixed(2)}px`;
			// 自然高度: 标题原宽下测量(展示型标题通常横贯版心,宽度沿用原盒)。
			item.node.style.width = `${ob.width}px`;
			item.node.style.height = 'auto';
			const natural = item.node.scrollHeight + 2;
			item.node.style.height = `${natural}px`;
			for (const candidate of annexCandidateBoxes(ob, natural, pageH, ANNEX_GAP)) {
				if (areaHasInk(candidate)) {
					continue;
				}
				item.box = candidate;
				item.node.style.left = `${candidate.left}px`;
				item.node.style.top = `${candidate.top}px`;
				if (item.node.scrollHeight <= natural + 1.5 && layoutWidthFits(item.node.scrollWidth, item.node.clientWidth) && !violatesGeometry(item)) {
					// 另置提交: 不画遮罩 —— 原文标题保持可见,译文是附加而非替换。
					item.node.setAttribute('data-pm-annex', 'true');
					item.node.style.visibility = '';
					item.node.removeAttribute('data-pm-unfit');
					item.committed = true;
					setKeptMark(item.id, undefined, null);
					annexed++;
					return true;
				}
			}
		}
		restoreOriginalBox(item);
		return false;
	};

	// ---- give up on a block: stays original forever (it was never shown) -----
	(page as HTMLElement & { pmRevert?: (ids: string[]) => void }).pmRevert = (ids: string[]): void => {
		for (const id of ids) {
			const item = byId.get(id);
			if (!item) {
				continue;
			}
			// LO-7: 大标题在放弃前最后尝试整体另置(成功即显示,计 committed)。
			if (!item.committed && !item.abandoned && item.node.getAttribute('data-pm-type') === 'title' && tryAnnexTitle(item)) {
				continue;
			}
			item.abandoned = true;
			// 放弃原因 (2.7.0): 末位适配留下的阶段;没走过缩字流程就是压缩轮次用尽。
			item.abandonReason = item.fitFailure ?? { stage: 'compress', overflow: item.lastOverflow };
			if (item.committed) {
				// Only reachable in pathological re-measures; undo the reveal.
				clearMask(id);
				item.committed = false;
			}
			item.node.style.visibility = 'hidden';
			item.node.setAttribute('data-pm-unfit', 'true');
			setKeptMark(item.id, item.originalBox, 'unfit', fitFailureLabel(item.abandonReason));
		}
	};

	/**
	 * 悬停看原文 (3.1.0, 覆盖模式): 已提交块的遮罩临时清掉、译文隐去,原文在原位
	 * 露出;off 时遮罩重画、译文复现。只对已提交且未放弃的块生效 —— 未提交块本来
	 * 就显示着原文,没有可"看"的。不改 committed 状态,统计与审计不受影响。
	 */
	(page as HTMLElement & { pmPeek?: (ids: string[], on: boolean) => void }).pmPeek = (ids: string[], on: boolean): void => {
		for (const id of ids) {
			const item = byId.get(id);
			if (!item || !item.committed || item.abandoned) {
				continue;
			}
			if (on) {
				clearMask(id);
				item.node.style.visibility = 'hidden';
			}
			else {
				paintMask(id);
				item.node.style.visibility = '';
			}
		}
	};

	// ---- 几何安全复核 (1.1.0 目标架构第 5 步): 排版后的整页审计 -------------
	// 保护性不变量(集成清单,1.0.2 教训):
	//  - 只动 committed 且未 abandoned 的块(未提交块不可见,无几何足迹);
	//  - mask 按原始行矩形绘制,盒回退不需要重绘;un-commit 与 pmRevert 同动作
	//    (clearMask + 隐藏 + data-pm-unfit),原文完整重现;
	//  - 页高/画布永不改;每轮只收缩不增长 → 幂等收敛;上限 4 轮防病态;
	//  - 只在 FINAL 状态由 reportPlacement 调用,provisional pass 永不触发。
	// 处置顺序与 pmShrinkFit 相反:回退扩展(违例几乎都来自扩展)→ 原盒缩字梯
	// → 仍不适配才放弃(保留原文,诚实计数)。
	(page as HTMLElement & { pmGeometryAudit?: () => { violations: number; adjusted: number; reverted: number; detail?: string[] } }).pmGeometryAudit = (): {
		violations: number;
		adjusted: number;
		reverted: number;
		detail?: string[];
	} => {
		const pageW = canvas.width / BITMAP_SCALE;
		const pageH = canvas.height / BITMAP_SCALE;
		const preserved = geometric.filter(b => !byId.has(b.id)).filter(b => !items.some(i => i.id.startsWith(`${b.id}::p`))).map(b => ({
			id: b.id,
			box: pxOf.get(b.id)!
		})).filter(p => !!p.box) // P2-14: 审计与扩展共用同一份墨迹遮挡物 —— 压住参考文献/表格原文的
			// 已提交块现在会被看见并回退。
			.concat(inkObstacles, items.filter(i => i.abandoned).map(i => ({ id: i.id, box: i.box })));
		let firstCount = 0;
		let adjusted = 0;
		let reverted = 0;
		const detail: string[] = [];
		// 每轮处置**全部**违例 (2.0.6, 审核 P3): 旧实现每轮只处置 violations[0]
		// 且硬上限 4 轮 —— 一页超过 4 个违例时,其余的既没被修也没进诊断,
		// 系统性低报。处置只会收缩/回退盒子(不会制造新重叠),整轮处置后
		// 再复审仍然单调收敛;4 轮上限保留为病态防线(同轮内每个 offender
		// 只处置一次)。
		for (let round = 0; round < 4; round++) {
			const placed: AuditBox[] = items.filter(i => i.committed && !i.abandoned).flatMap(i =>
				(i.flowBoxes ?? [i.box]).map(box => ({ id: i.id, box, originalBox: i.flowBoxes ? { ...box, width: 0, height: 0 } : i.originalBox }))
			);
			const violations = auditPlacedBoxes(placed, { images: imageBoxes, preserved }, pageW, pageH);
			if (!violations.length) {
				break;
			}
			if (round === 0) {
				firstCount = violations.length;
			}
			const handledThisRound = new Set<string>();
			for (const v of violations) {
				if (handledThisRound.has(v.id)) {
					continue; // 同一 offender 在多条违例里出现: 一轮只处置一次
				}
				// 陈旧违例重验 (2.0.10, 审核 P3): 违例清单是处置前的快照 ——
				// 同轮内先处置的 offender 收缩后,归责给后处置者的重叠可能已经
				// 消失;不重验就会把只有靠扩展才放得下的块无谓地**永久**回退成
				// 英文。用当前盒重算该条违例,已低于容差则跳过。
				const currentPlaced: AuditBox[] = items.filter(i => i.committed && !i.abandoned).flatMap(i =>
					(i.flowBoxes ?? [i.box]).map(box => ({ id: i.id, box, originalBox: i.flowBoxes ? { ...box, width: 0, height: 0 } : i.originalBox }))
				);
				if (!violationStillPresent(v, currentPlaced, { images: imageBoxes, preserved }, pageW, pageH)) {
					continue;
				}
				handledThisRound.add(v.id);
				detail.push(`${v.kind}:${v.id}${v.otherId ? '→' + v.otherId : ''}(${Math.round(v.area)}px²)`);
				const item = byId.get(v.id);
				if (!item || !item.committed || item.abandoned) {
					continue;
				}
				applyBox(item, item.originalBox.width, item.originalBox.height);
				let fits = ladderFits(item);
				if (!fits) {
					const floor = Math.min(SHRINK_FLOOR_PT * pxPerPoint, item.fontPx * 0.82);
					for (const factor of SHRINK_STEPS) {
						const px = Math.max(floor, item.fontPx * factor);
						item.node.style.fontSize = `${px.toFixed(2)}px`;
						fits = ladderFits(item);
						if (fits || px <= floor) {
							break;
						}
					}
				}
				if (fits) {
					adjusted++;
				}
				else {
					clearMask(item.id);
					item.committed = false;
					item.abandoned = true;
					item.abandonReason = { stage: 'audit', overflow: item.lastOverflow };
					item.node.style.visibility = 'hidden';
					item.node.setAttribute('data-pm-unfit', 'true');
					setKeptMark(item.id, item.originalBox, 'unfit', fitFailureLabel(item.abandonReason));
					item.node.style.fontSize = `${item.fontPx.toFixed(2)}px`;
					reverted++;
				}
			}
		}
		return { violations: firstCount, adjusted, reverted, detail };
	};

	// ---- placement probe: localise a blank-where-text-should-be -------------
	// Samples the base bitmap + mask under each block. Diagnostic only (guarded,
	// geometry/booleans, never text). See probeStrictPlacement() for the 口径.
	// 5.4: `only` limits the probe to some blocks, so the session can run it in slices.
	(page as HTMLElement & { pmProbe?: (samplePixels?: boolean, only?: ReadonlySet<string>) => StrictProbeRow[] }).pmProbe = (
		samplePixels = true,
		only?: ReadonlySet<string>
	): StrictProbeRow[] => {
		const [pr, pg, pb] = parseRgb(paper);
		const w = ctx?.canvas.width ?? 1;
		const h = ctx?.canvas.height ?? 1;
		const rows: StrictProbeRow[] = [];
		for (const item of items) {
			if (only && !only.has(item.id)) continue;
			const state: StrictProbeRow['state'] = item.committed ? 'committed' : item.abandoned ? 'abandoned' : 'pending';
			let baseInk = false;
			let maskOpaque = false;
			try {
				// The same three points per line as always, but read with ONE
				// getImageData per canvas over the block's sample area: each call
				// costs ~0.3 ms whatever its size, and 1×1 reads (6 per line) made
				// a 25-block page probe 200–350 ms on device (5.4).
				const pts: [number, number][] = [];
				for (const line of samplePixels ? lineBoxesFor.get(item.id) ?? [] : []) {
					for (const fx of [0.5, 0.2, 0.8]) {
						pts.push([
							Math.max(0, Math.min(w - 1, Math.round((line.left + line.width * fx) * BITMAP_SCALE))),
							Math.max(0, Math.min(h - 1, Math.round((line.top + line.height * 0.5) * BITMAP_SCALE)))
						]);
					}
				}
				if (pts.length) {
					const x0 = Math.min(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1]));
					const rw = Math.max(...pts.map(p => p[0])) - x0 + 1, rh = Math.max(...pts.map(p => p[1])) - y0 + 1;
					const at = (data: Uint8ClampedArray, [bx, by]: [number, number], c: number): number => data[((by - y0) * rw + (bx - x0)) * 4 + c] ?? 0;
					if (ctx) {
						const d = ctx.getImageData(x0, y0, rw, rh).data;
						baseInk = pts.some(p => Math.abs(at(d, p, 0) - pr) + Math.abs(at(d, p, 1) - pg) + Math.abs(at(d, p, 2) - pb) > 48);
					}
					if (maskCtx) {
						const m = maskCtx.getImageData(x0, y0, rw, rh).data;
						maskOpaque = pts.some(p => at(m, p, 3) > 12);
					}
				}
			}
			catch { /* 探针纯诊断: 取样失败留默认值 */ }
			rows.push({
				id: item.id,
				type: item.node.getAttribute('data-pm-type') ?? '',
				state,
				left: Math.round(item.box.left),
				top: Math.round(item.box.top),
				width: Math.round(item.box.width),
				height: Math.round(item.box.height),
				baseInk,
				maskOpaque,
				bitmapSampled: samplePixels,
				measurement: {
					fontPx: item.fontPx,
					lineHeight: item.node.style.lineHeight,
					scrollWidth: item.node.scrollWidth,
					scrollHeight: item.node.scrollHeight,
					overflow: item.lastOverflow
				},
				...(item.inkFailure ? { inkFailure: item.inkFailure } : {}),
				...(item.flowBoxes ? { flowRegions: item.flowBoxes.map(b => ({ ...b })) } : {}),
				...(item.node.hasAttribute('data-pm-annex') ? { annex: true } : {}),
				...(item.abandoned ? { abandonReason: fitFailureLabel(item.abandonReason) } : {})
			});
		}
		return rows;
	};

	// ---- live placement stats (#6): never a silent English block -----------
	(page as HTMLElement & { pmStats?: () => StrictPageStats }).pmStats = (): StrictPageStats => {
		let committed = 0;
		let abandoned = unsafeLegendMasks.size;
		let pending = 0;
		for (const item of items) {
			if (item.committed) {
				committed++;
			}
			else if (item.abandoned) {
				abandoned++;
			}
			else {
				pending++;
			}
		}
		return {
			replaceable: items.length + unsafeLegendMasks.size,
			committed,
			abandoned,
			pending,
			tableIntentional,
			tableFailed,
			imageExcluded,
			untranslated,
			tooSmall,
			annexed,
			inkBlocked,
			gentleShrinks,
			keptText,
			layoutMs: Math.round(layoutMs)
		};
	};

	// ---- 放弃清单 (2.7.0, 审核 B-1): 不采样像素,随时可读,供诊断把块级 state
	// 与排版结果联表 —— "翻译成功但从未显示"不再报成 translated。
	(page as HTMLElement & { pmAbandoned?: () => AbandonedBlock[] }).pmAbandoned =
		(): AbandonedBlock[] => [...items.filter(i => i.abandoned).map(i => ({ id: i.id, reason: fitFailureLabel(i.abandonReason) })), ...skipped];

	// 5.4: time each placement pass (numbers only) — which one blocks the main thread.
	// `at` is the wall clock when the pass ended, so a stall can be lined up with it.
	const PASS_CAP = 160;
	const passTimes: { pass: string; ms: number; n: number; at: number }[] = [{
		pass: 'build',
		ms: Math.round(now() - buildStartedAt),
		n: items.length,
		at: Date.now()
	}];
	const timed = (name: string): void => {
		const host = page as unknown as Record<string, unknown>;
		const fn = host[name] as ((...a: unknown[]) => unknown) | undefined;
		if (typeof fn !== 'function') return;
		host[name] = (...args: unknown[]): unknown => {
			const t0 = now();
			try {
				return fn(...args);
			}
			finally {
				if (passTimes.length < PASS_CAP) {
					passTimes.push({
						at: Date.now(),
						pass: name.replace(/^pm/, ''),
						ms: Math.round(now() - t0),
						n: Array.isArray(args[0]) ? args[0].length : args[0] instanceof Map ? args[0].size : items.length
					});
				}
			}
		};
	};
	for (const name of ['pmSettleStrict', 'pmExpandFit', 'pmShrinkFit', 'pmRevert', 'pmApplyCompressed', 'pmGeometryAudit', 'pmProbe']) timed(name);
	(page as HTMLElement & { pmPassTimes?: () => { pass: string; ms: number; n: number; at: number }[] }).pmPassTimes = () => passTimes.map(t => ({ ...t }));
	(page as HTMLElement & { pmItemIds?: () => string[] }).pmItemIds = () => items.map(i => i.id);
	// 5.4: the session records its own steps around this page in the same list.
	(page as HTMLElement & { pmRecordPass?: (pass: string, ms: number, n: number, at?: number) => void }).pmRecordPass = (pass, ms, n, at) => {
		if (passTimes.length < PASS_CAP) passTimes.push({ pass, ms: Math.round(ms), n, at: at ?? Date.now() });
	};

	logger.debug(MODULE, `page ${input.pageIndex + 1}: ${items.length} strict block(s), ${guard.regions.length} protected table(s)`);
	return {
		element: page,
		blocksPlaced: items.length,
		stats: {
			replaceable: items.length + unsafeLegendMasks.size,
			committed: 0,
			abandoned: unsafeLegendMasks.size,
			pending: items.length,
			tableIntentional,
			tableFailed,
			imageExcluded,
			untranslated,
			tooSmall,
			annexed: 0,
			inkBlocked: 0,
			layoutMs: Math.round(layoutMs)
		}
	};
}

/** Read a strict page's live placement stats, or null if not a strict page. */
export interface GeometryAuditResult {
	violations: number;
	adjusted: number;
	reverted: number;
	/** 每轮处置的违例: kind:块id[→对方id](新增面积) — 只有 id 与几何,无文本。 */
	detail?: string[];
}

/**
 * 排版后的几何安全复核(纯审计在 layoutSafety.ts;处置在页内钩子)。由
 * reportPlacement 在页面达到 FINAL 状态后调用一次;返回 null 表示该元素
 * 不是 strict 页。
 */
export function auditStrictGeometry(element: HTMLElement): GeometryAuditResult | null {
	const fn = (element as HTMLElement & { pmGeometryAudit?: () => GeometryAuditResult }).pmGeometryAudit;
	return fn ? fn() : null;
}

export function strictPageStats(element: HTMLElement): StrictPageStats | null {
	const fn = (element as HTMLElement & { pmStats?: () => StrictPageStats }).pmStats;
	return fn ? fn() : null;
}

/**
 * Per-block placement probe (审核: 封面「标题空洞」定位). For each replaceable
 * block it reports whether the BASE page bitmap still shows ink under the block
 * and whether the mask is opaque there — separating two causes of a blank where
 * text should be:
 *   baseInk=false                → the independent page.render() never drew those
 *                                  glyphs; the abandon fallback (show-original-
 *                                  through) has nothing to reveal. A base-bitmap
 *                                  render/font/timing gap, NOT a placement bug.
 *   baseInk=true & maskOpaque=true (but not committed) → a mask is covering the
 *                                  original that should be showing — a real mask
 *                                  leak / mis-placed line rects.
 * Geometry + booleans only, never text. Returns null on a non-strict element.
 */
export interface StrictProbeRow {
	bitmapSampled?: boolean;
	measurement?: { fontPx: number; lineHeight: string; scrollWidth: number; scrollHeight: number; overflow?: FitFailure['overflow'] };
	id: string;
	type: string;
	state: 'committed' | 'abandoned' | 'pending';
	left: number;
	top: number;
	width: number;
	height: number;
	/** Base page bitmap still has ink under the block (original would show if unmasked). */
	baseInk: boolean;
	/** Actual occupied regions; the outer box can include image holes. */
	flowRegions?: PixelBox[];
	inkFailure?: InkFailure & { flowIndex?: number };
	/** The mask is opaque over the block (original covered). */
	maskOpaque: boolean;
	/** LO-7 (2.4.0): 该块是「整体另置」的大标题译文(原文未遮,box 是另置位置)。 */
	annex?: boolean;
	/** 放弃原因 (2.7.0): "stage/overflow" 枚举串,仅 abandoned 行有;无文本。 */
	abandonReason?: string;
}

/** 放弃块清单 (2.7.0): id + 原因枚举串,无文本。 */
export interface AbandonedBlock {
	id: string;
	reason: string;
}

export function strictAbandonedBlocks(element: HTMLElement): AbandonedBlock[] | null {
	const fn = (element as HTMLElement & { pmAbandoned?: () => AbandonedBlock[] }).pmAbandoned;
	return fn ? fn() : null;
}

export function probeStrictPlacement(element: HTMLElement, samplePixels = true, only?: ReadonlySet<string>): StrictProbeRow[] | null {
	const fn = (element as HTMLElement & { pmProbe?: (samplePixels?: boolean, only?: ReadonlySet<string>) => StrictProbeRow[] }).pmProbe;
	return fn ? fn(samplePixels, only) : null;
}

/** 5.4: the strict page's item ids in placement order (for sliced probes). */
export function strictItemIds(element: HTMLElement): string[] {
	const fn = (element as HTMLElement & { pmItemIds?: () => string[] }).pmItemIds;
	return fn ? fn() : [];
}

/**
 * Measure with font-readiness insurance. `onMeasured` fires with the unfit
 * list and a `final` flag: exactly ONE call per render carries final=true —
 * the measure taken after web fonts settled, and the ONLY pass that reveals
 * fitting blocks or lets the caller spend a compress round. Provisional passes
 * (final=false) reveal nothing and must not drive any consequential action;
 * acting on their fallback-font metrics is what made long-text translations
 * flash in and then vanish.
 */
export function settleStrictPage(element: HTMLElement, onMeasured: (unfit: UnfitBlock[], final: boolean) => void, fontTimeoutMs = 5000): void {
	const settle = (element as HTMLElement & { pmSettleStrict?: (commitFitting: boolean) => UnfitBlock[] }).pmSettleStrict;
	if (!settle) {
		return;
	}
	let fonts: { status?: string; ready?: Promise<unknown> } | undefined;
	try {
		fonts = (element.ownerDocument as Document & { fonts?: { status?: string; ready?: Promise<unknown> } }).fonts;
	}
	catch {
		fonts = undefined;
	}
	const ready = fonts?.ready;
	if (!fonts || !ready) {
		onMeasured(settle(true), true); // no font API — this is the final pass
		return;
	}
	const f = fonts;
	// 超时保险 + 单次 final 闸 (1.2.2, 审核项): document.fonts.ready 是一个可以
	// 永不 resolve 的 Promise(字体源挂起、隐藏文档)。没有超时,final 测量永远
	// 不来,整页停在 provisional、一个块都不 reveal —— 用户看到"翻译完成但页面
	// 还是英文"。fireFinal 由闸保证至多执行一次,无论它来自 ready、第二波、
	// 超时还是异常兜底,竞争各方都安全;超时触发时用当时已渲染的字体测量,
	// 比永远不显示强。
	let finalFired = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	const fireFinal = (): void => {
		if (finalFired) {
			return;
		}
		finalFired = true;
		if (timer !== null) {
			try {
				clearTimeout(timer);
			}
			catch { /* timers may be gone in a tearing-down document */ }
			timer = null;
		}
		if (element.isConnected) {
			onMeasured(settle(true), true);
		}
	};
	try {
		timer = setTimeout(fireFinal, fontTimeoutMs);
	}
	catch { /* no timer API — ready / 兜底 still fire the final */ }
	onMeasured(settle(false), false); // provisional: measure only, reveal nothing
	try {
		void ready.then(() => {
			if (finalFired || !element.isConnected) {
				return;
			}
			const secondWave = f.status === 'loading' ? f.ready : undefined;
			if (secondWave) {
				// A second load wave started — one more provisional pass now,
				// the final one when it completes (or when the timeout wins).
				onMeasured(settle(false), false);
				void secondWave.then(() => {
					fireFinal();
				});
				return;
			}
			fireFinal();
		});
	}
	catch {
		fireFinal(); // insurance: never leave the caller waiting
	}
}

/**
 * Apply a compressed retry's shorter translations to the live page: patches
 * the block text in place (no page rebuild → committed blocks never flicker),
 * measures, reveals those that now fit, and returns the ones still too long.
 */
export function applyCompressedStrict(element: HTMLElement, updates: Map<string, string>): UnfitBlock[] {
	const apply = (element as HTMLElement & { pmApplyCompressed?: (m: Map<string, string>) => UnfitBlock[] }).pmApplyCompressed;
	return apply ? apply(updates) : [];
}

/**
 * The retry plan for a set of unfit blocks (5.2, 审核 C-P1-1): first the
 * font-shrink ladder, which keeps every word; only the blocks it cannot fit
 * get a budgeted compress round (budget-capable engines, rounds left), and the
 * rest revert to the original. Compressing first used to trade content for
 * room that a slightly smaller font would have found. Pure apart from the
 * `shrink` callback — unit-tested directly.
 */
export interface RetryPlan {
	/** Fitted by the shrink ladder. */
	shrunk: string[];
	compress: string[];
	/** No fit and no budgeted retry left: keep the original. */
	revert: string[];
}
export function planStrictRetry(
	unfit: UnfitBlock[],
	opts: { shrink: (ids: string[]) => string[]; roundsFor: (id: string) => number; maxRounds: number; budgetCapable: boolean }
): RetryPlan {
	const ids = unfit.map(u => u.id);
	const still = new Set(ids.length ? opts.shrink(ids) : []);
	const plan: RetryPlan = { shrunk: ids.filter(id => !still.has(id)), compress: [], revert: [] };
	for (const id of ids) {
		if (!still.has(id)) continue;
		if (opts.budgetCapable && opts.roundsFor(id) < opts.maxRounds) plan.compress.push(id);
		else plan.revert.push(id);
	}
	return plan;
}

export function revertStrictBlocks(element: HTMLElement, ids: string[]): void {
	(element as HTMLElement & { pmRevert?: (ids: string[]) => void }).pmRevert?.(ids);
}

/**
 * Last-resort font shrink for the listed blocks (94% → 88%, floor 8.5px).
 * Returns the ids that STILL do not fit — those are the only candidates left
 * for revertStrictBlocks.
 */
/**
 * 边界扩展空白测量 (移植自 BabelDOC Typesetting「算法3」, funstory-ai/BabelDOC,
 * AGPL-3.0): 右扩以版心 90% 为界、下扩以页高 95% 为界,被任何几何块/图形盒的
 * 最近边截断(3px 边距);上限右 ≤0.6×原宽、下 ≤max(两行, 0.5×原高)。
 * Pure — unit-tested.
 */
/**
 * 5.3: why a paragraph is still in the original language.
 * - `unfit`: translated, but the translation found no safe place in the
 *   original position (retrying will not help; Article flow has it in full);
 * - `failed`: the service returned nothing for it (re-translating the page can).
 * Paragraphs kept by design (data cells, figure text, rotated tables) are not
 * marked — they would cover tables and figures with marks.
 */
export type KeptMarkKind = 'unfit' | 'failed';

/**
 * 5.3 (审核 G4): a persistent, non-colour mark for a paragraph that stays in the
 * original — a thin line just left of its box (solid: did not fit; dashed:
 * not translated), naming the reason on hover and to screen readers. Before,
 * such paragraphs only flashed for two seconds after「查看译文」.
 */
export function keptMark(doc: Document, box: PixelBox, kind: KeptMarkKind, reason?: string): HTMLElement {
	const mark = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
	mark.className = 'pm-kept-mark';
	mark.setAttribute('data-pm-kept', kind);
	const text = kind === 'unfit'
		? getString('papermirror-kept-mark-unfit', { reason: unplacedReason(reason ?? '') })
		: getString('papermirror-kept-mark-failed');
	mark.title = text;
	// TRACE 6.0 (iOS M4c): the reason alone, for the app's sheet (no hover there).
	if (kind === 'unfit') mark.setAttribute('data-pm-reason', unplacedReason(reason ?? ''));
	mark.setAttribute('role', 'note');
	mark.setAttribute('aria-label', text);
	mark.style.left = `${Math.max(0, box.left - KEPT_MARK_OFFSET)}px`;
	mark.style.top = `${box.top}px`;
	mark.style.height = `${box.height}px`;
	// How wide the paragraph beside it is, for a tap on it (the paragraph itself is in the drawing only).
	mark.setAttribute('data-pm-width', String(Math.round(box.width)));
	return mark;
}
/** Distance from the paragraph's left edge to the mark's hit strip (px). */
export const KEPT_MARK_OFFSET = 9;

/**
 * 「查看保留原文」的可见定位指示 (2.0.5, 审核 P2-19)。
 *
 * 保留原文的块 (`[data-pm-unfit]`) 是被 `visibility:hidden` 的**译文** div ——
 * 用户看到的是位图上同一矩形里的原文。旧实现直接给这个隐藏节点描边/加
 * 动画类: `visibility:hidden` 连 outline 和背景一起隐藏,用户点「查看保留
 * 原文」什么也看不到。
 *
 * 修复: 不动隐藏节点本身,而是在其 offsetParent 里按同一几何画一个**独立
 * 的可见标记层**(visibility:hidden 不影响布局,offsetLeft/Top/Width/Height
 * 仍是原文所在矩形),限时后自动移除。返回 null 表示无法定位(节点已脱离
 * 文档/无宿主)—— 调用方应把 null 视为「没有闪到任何东西」,继续走回退
 * 路径,而不是像旧代码那样凭节点存在就返回 true 屏蔽回退。
 */
export function flashKeptIndicator(node: HTMLElement, durationMs = 2000): HTMLElement | null {
	const doc = node.ownerDocument;
	// 只认 offsetParent (2.0.10, 审核 P3): 旧的 `?? parentElement` 兜底在
	// display:none 的面板里伪造「闪成功」—— offsetParent 为 null 但 parentElement
	// 在,0 几何 marker 照建、返回非 null,调用方以为闪到了就不走回退路径,
	// 覆盖模式点「查看保留原文」依旧什么也看不见。定位不了就如实返回 null。
	const host = node.offsetParent as HTMLElement | null;
	if (!doc || !host || !node.isConnected) {
		return null;
	}
	const marker = doc.createElementNS(HTML_NS, 'div') as HTMLElement;
	marker.className = 'pm-kept-indicator';
	marker.style.position = 'absolute';
	marker.style.left = `${node.offsetLeft}px`;
	marker.style.top = `${node.offsetTop}px`;
	marker.style.width = `${node.offsetWidth}px`;
	marker.style.height = `${node.offsetHeight}px`;
	marker.style.outline = '2px solid rgba(240, 173, 78, 0.95)';
	marker.style.background = 'rgba(240, 173, 78, 0.18)';
	marker.style.pointerEvents = 'none';
	marker.style.zIndex = '10';
	host.appendChild(marker);
	doc.defaultView?.setTimeout(() => marker.remove(), durationMs);
	return marker;
}

/**
 * 墨迹遮挡物选择 (2.0.4, 审核 P2-14) — pure, unit-tested。
 * 与 `geometric` 的过滤条件 (`!isReference`) 严格互补: 被排除出替换流水线、
 * 但墨迹仍留在位图上的块。没有 lineRectsPdf 的块没有可用几何,无从避让,
 * 只能排除。
 *
 * 2.8.14: 表题(`type === 'table'`)从这里移出 —— 它现在进 `geometric` 参与
 * 替换,不再"永不参与"。两个集合必须**严格互补**: 表题若同时留在这里,
 * 排版成功的表题会把自己的原盒当成遮挡物,扩边与几何审计立刻判它压盖自己。
 * 排版失败的表题由 `preserved`(进了 geometric 却没成为 item 的块)接住,
 * 遮挡不丢。
 */
export function selectInkObstacleBlocks<T extends { isReference?: boolean; translationMode?: string; type?: string; lineRectsPdf?: unknown[] }>(
	blocks: T[]
): T[] {
	return blocks.filter(b => isKeptReference(b) && !!b.lineRectsPdf?.length);
}

/**
 * 参考文献是"内容类别",不直接决定能不能显示 (2.12.12, 内容保留规则审核第 3 条)。
 *
 * 以前 `geometric` 无条件排除 `isReference`,而提取阶段开了"翻译参考文献"时
 * 只是不给它打 preserve —— 于是**允许翻译不等于允许显示**:请求花了钱,页面仍是英文。
 * 现在只有**仍保留原文**的参考文献(translationMode === 'preserve')留作墨迹遮挡物;
 * 允许翻译的进排版,放不下由 `preserved` 接住,遮挡不丢。
 */
function isKeptReference(b: { isReference?: boolean; translationMode?: string }): boolean {
	return !!b.isReference && b.translationMode === 'preserve';
}

/** 进入替换流水线的块 —— 与 selectInkObstacleBlocks 严格互补。 */
export function selectGeometricBlocks<T extends { isReference?: boolean; translationMode?: string; type?: string; lineRectsPdf?: unknown[] }>(
	blocks: T[]
): T[] {
	return blocks.filter(b => !isKeptReference(b) && !!b.lineRectsPdf?.length);
}

/**
 * 图像准入规则 (2.0.4, 审核 P2-15) — pure, unit-tested。
 * 遮罩对图像是硬裁剪 (paintMask 的 clearRect 保证 mask∩image === 0),
 * 因此文本盒的准入必须服从同一条规则: 与任何图像的重叠超过盒面积 2%
 * (几何噪声容差,与 layoutSafety 审计的 tol 同数量级) 即拒绝替换。
 * 旧阈值 15% 留下一条"英文透出 + 中文叠印"的容差带。
 */
export function overlapsImageInk(box: PixelBox, imageBoxes: PixelBox[]): boolean {
	const area = box.width * box.height;
	return area > 0 && imageBoxes.some(img => intersectArea(box, img) > area * 0.02);
}

/**
 * 行面积落进图像矩形的比例 (3.1.7) — pure。每行只取与它相交最多的那张图,
 * 分母是所有行矩形的面积和;0 = 没有一行碰到图。
 */
export function imageInkFraction(lineBoxes: PixelBox[], imageBoxes: PixelBox[]): number {
	let total = 0;
	let inside = 0;
	for (const line of lineBoxes) {
		const area = line.width * line.height;
		if (area <= 0) {
			continue;
		}
		total += area;
		let best = 0;
		for (const img of imageBoxes) {
			best = Math.max(best, intersectArea(line, img));
		}
		inside += best;
	}
	return total > 0 ? inside / total : 0;
}

/**
 * 表格单元格块判据 (2.7.3) — pure。整格块与逐 member 兜底块的 id 都是
 * `…-table-T-rR-cC` 形,或带 tableRow;它们 type 仍是 paragraph,但字号、
 * 缩字豁免、页面基准字号都要按单元格处理。
 */
export function isTableCellBlock(block: { id: string; tableRow?: number }): boolean {
	return typeof block.tableRow === 'number' || /-table-\d+-r\d+-c\d+/.test(block.id);
}

/** 页面基准字号的样本 (2.7.3) — pure: 只有正文流块,表格单元格不算。 */
export function bodyAnchorSizes(
	blocks: { id: string; type: string; fontSize?: number; tableRow?: number; sourceRegion?: SourceBlock['sourceRegion']; figureLabel?: true }[]
): number[] {
	// TRACE B1: a figure's labels are not body text either.
	return blocks.filter(b => (b.type === 'paragraph' || b.type === 'list') && !isTableCellBlock(b) && b.sourceRegion?.kind !== 'legend-item' && !b.figureLabel)
		.map(b => b.fontSize ?? 0);
}

/** 末位缩字梯 (2.7.3) — pure: 孤立块三档 (…0.82),其余两档。 */
export function shrinkStepsFor(blockType: string, opts?: { isTableCell?: boolean; tinyLine?: boolean }): number[] {
	// 'table' = 表标题那一行 (2.8.14),不是表格主体 —— 它与 caption 同类,
	// 是页面上的孤立小盒,缩字不会与相邻正文比出「发花」。
	const isolated = !!opts?.isTableCell || !!opts?.tinyLine
		|| blockType === 'heading' || blockType === 'title'
		|| blockType === 'caption' || blockType === 'table';
	return isolated ? SHRINK_STEPS_ISOLATED : SHRINK_STEPS;
}

/**
 * 一次扩展的裁决 (2.7.5, 审核 P2) — pure(检查函数由调用方注入,便于单测):
 * 先容量,再几何,再墨迹;**只有实际执行并失败的检查**才是裁决结果。此前
 * `clean = fits && !violates` 合并后,容量不够也被记成 geometry 否决,
 * abandonReason 里 expand-geometry 虚高,误导规则调整。
 */
export type ExpansionVerdict = 'fit' | 'capacity' | 'geometry' | 'ink';
export function expansionVerdict<T>(
	item: T,
	fitsBox: (item: T) => boolean,
	violatesGeometry: (item: T) => boolean,
	hitsInk: (item: T) => boolean
): ExpansionVerdict {
	if (!fitsBox(item)) {
		return 'capacity';
	}
	if (violatesGeometry(item)) {
		return 'geometry';
	}
	if (hitsInk(item)) {
		return 'ink';
	}
	return 'fit';
}

/** 底线组合的扩展顺序 (2.7.3) — pure: 新占面积小的先试。 */
export function orderExpansions(expansions: [number, number][]): [number, number][] {
	return [...expansions].sort((a, b) => a[0] * a[1] - b[0] * b[1]);
}

/** Try small vertical additions before the maximum, without entering gutters.
 * Every candidate still passes glyph, geometry and bitmap-ink checks. */
export function verticalExpansionCandidates(width: number, height: number, down: number, fontPx: number): [number, number][] {
	if (!(down > 0) || !Number.isFinite(down)) return [];
	const step = Math.max(0.25, fontPx / 8, down / 32);
	const result: [number, number][] = [];
	for (let extra = Math.min(step, down); extra < down; extra += step) {
		result.push([width, height + extra]);
	}
	result.push([width, height + down]);
	return result;
}

export function computeExpansionAllowance(
	box: PixelBox,
	blockers: PixelBox[],
	pageW: number,
	pageH: number,
	fontPx: number,
	strictSourceWidth = false
): { right: number; down: number } {
	let right = Math.max(0, pageW * 0.9 - (box.left + box.width));
	let down = Math.max(0, pageH - Math.max(3, fontPx * 0.3) - (box.top + box.height));
	for (const other of blockers) {
		// 1.1.4 字段修复 (首字下沉页 overlap:region-7→region-8): 判据从"起点在
		// 我边缘之外"改为"延伸超过我的边缘"——与我已有轻微重叠的邻居(drop cap
		// 行矩形常态)此前不算遮挡物,扩张会径直穿过它;现在一律按其近边截断,
		// 已重叠者截为 0。
		const vOverlap = Math.min(box.top + box.height, other.top + other.height) - Math.max(box.top, other.top);
		if (vOverlap > 2 && other.left + other.width > box.left + box.width - 1) {
			right = Math.min(right, other.left - (box.left + box.width) - 3);
		}
		const hOverlap = Math.min(box.left + box.width, other.left + other.width) - Math.max(box.left, other.left);
		if (hOverlap > 2 && other.top + other.height > box.top + box.height - 1) {
			down = Math.min(down, other.top - (box.top + box.height) - 3);
		}
	}
	right = Math.max(0, Math.min(right, box.width * 0.6));
	down = Math.max(0, Math.min(down, Math.max(fontPx * 2.8, box.height * 0.5)));
	return { right: strictSourceWidth ? 0 : right, down };
}

export function shrinkStrictBlocks(element: HTMLElement, ids: string[]): string[] {
	const shrink = (element as HTMLElement & { pmShrinkFit?: (ids: string[]) => string[] }).pmShrinkFit;
	return shrink ? shrink(ids) : ids;
}

/**
 * 无损扩边优先 (2.2.2, 计划 第三批 item3): 压缩/缩字之前先只靠邻近安全空白
 * (原字号、原文不动)救回能救的块。返回仍未适配的 id —— 只有这些才需要进入
 * 后续的压缩→缩字→保留原文流程。找不到 hook(理论上不会)时保守返回全部。
 */
export function expandStrictBlocks(element: HTMLElement, ids: string[]): string[] {
	const expand = (element as HTMLElement & { pmExpandFit?: (ids: string[]) => string[] }).pmExpandFit;
	return expand ? expand(ids) : ids;
}

/** Certify a caption's paper area; extraction metadata alone cannot authorize painting over a figure. */
/** TRACE B1: a label's box with a margin around it. */
export function labelHalo(box: PixelBox, margin: number): PixelBox {
	return { left: box.left - margin, top: box.top - margin, width: box.width + 2 * margin, height: box.height + 2 * margin };
}

/**
 * TRACE B1: is a figure label set on plain paper? The margin around its lines
 * (inside `box`) must be near-white and grey-free, as for a caption, but one
 * line is enough and the box may be small. Unreadable pixels: no.
 */
export function labelBackgroundIsClear(
	ctx: CanvasRenderingContext2D,
	box: PixelBox,
	lines: PixelBox[],
	scale: number,
	paper: readonly [number, number, number] = [255, 255, 255]
): boolean {
	if (!lines.length || box.width < 6 || box.height < 4) return false;
	const left = Math.floor(box.left * scale), top = Math.floor(box.top * scale);
	const width = Math.ceil(box.width * scale), height = Math.ceil(box.height * scale);
	if (left < 0 || top < 0 || left + width > ctx.canvas.width || top + height > ctx.canvas.height) return false;
	try {
		const data = ctx.getImageData(left, top, width, height).data;
		let clean = 0, total = 0;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const px = (left + x) / scale, py = (top + y) / scale;
				if (lines.some(l => px >= l.left - 0.5 && px <= l.left + l.width + 0.5 && py >= l.top - 0.5 && py <= l.top + l.height + 0.5)) continue;
				const offset = (y * width + x) * 4;
				const r = data[offset]!, g = data[offset + 1]!, b = data[offset + 2]!;
				total++;
				// Plain paper is the page's own paper colour (a dark reading theme paints it
				// dark: 6.0 acceptance, 2757 p2), not white.
				if (
					data[offset + 3]! > 250 && Math.abs(r - paper[0]) <= 20 && Math.abs(g - paper[1]) <= 20 && Math.abs(b - paper[2]) <= 20 &&
					Math.max(r, g, b) - Math.min(r, g, b) < 15 + Math.max(...paper) - Math.min(...paper)
				) clean++;
			}
		}
		return total >= 20 && clean / total >= 0.98;
	} catch {
		return false;
	}
}

export function captionBackgroundIsClear(
	ctx: CanvasRenderingContext2D,
	box: PixelBox,
	lines: PixelBox[],
	scale: number,
	paper: readonly [number, number, number] = [255, 255, 255]
): boolean {
	if (lines.length < 2 || box.width < 20 || box.height < 10) return false;
	const left = Math.floor(box.left * scale), top = Math.floor(box.top * scale);
	const width = Math.ceil(box.width * scale), height = Math.ceil(box.height * scale);
	if (left < 0 || top < 0 || left + width > ctx.canvas.width || top + height > ctx.canvas.height) return false;
	try {
		const data = ctx.getImageData(left, top, width, height).data;
		const step = Math.max(1, Math.floor(Math.sqrt(width * height / 5000)));
		let clean = 0, total = 0;
		for (let y = 0; y < height; y += step) {
			for (let x = 0; x < width; x += step) {
				const px = (left + x) / scale, py = (top + y) / scale;
				if (lines.some(l => px >= l.left - 0.5 && px <= l.left + l.width + 0.5 && py >= l.top - 0.5 && py <= l.top + l.height + 0.5)) continue;
				const offset = (y * width + x) * 4;
				const r = data[offset]!, g = data[offset + 1]!, b = data[offset + 2]!;
				total++;
				// Plain paper is the page's own paper colour (a dark reading theme paints it
				// dark: 6.0 acceptance, 2757 p2), not white.
				if (
					data[offset + 3]! > 250 && Math.abs(r - paper[0]) <= 20 && Math.abs(g - paper[1]) <= 20 && Math.abs(b - paper[2]) <= 20 &&
					Math.max(r, g, b) - Math.min(r, g, b) < 15 + Math.max(...paper) - Math.min(...paper)
				) clean++;
			}
		}
		return total >= 20 && clean / total >= 0.98;
	} catch {
		return false;
	}
}
