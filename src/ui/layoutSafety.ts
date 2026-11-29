/**
 * 几何安全验证 — 排版后的整页复核阶段(1.1.0 目标架构第 5 步,流水线末端
 * 唯一的新增阶段;方案审核结论)。
 *
 * 现状是"排版时避让"(computeExpansionAllowance 只看遮挡物的最近边启发式),
 * 缺"排版后复核":两个相邻不适配块可能同时扩进同一片空白而互相压盖,或
 * 扩展盒以启发式没覆盖到的姿势压住图形/preserve 表格单元。本模块是纯函数
 * 审计:输入已放置块的 当前盒+原始盒、遮挡物与页界,输出违例清单;处置
 * (回退扩展→缩字重试→放弃)由 strictPageReplacement 的 pmGeometryAudit
 * 钩子完成。
 *
 * 关键设计:文字之间报告新增违例;图片报告绝对侵入。原始 PDF 几何本身就存在紧贴与轻微重叠
 * (行矩形跨块交叠是常态),按绝对重叠报会淹没在误报里——所以每条规则都以
 * "现在的侵入面积 − 原始盒的侵入面积 > 容差"为准:排版没有让页面变得比
 * 原文更糟,就不算文字间违例。图片不适用此豁免,原文外接矩形可能包含绕图空洞。
 *
 * Pure module — no DOM, unit-tested.
 */

import type { PixelBox } from './translatedPageView';

export interface AuditBox {
	id: string;
	/** 当前盒(可能经过算法 3 扩展)。 */
	box: PixelBox;
	/** 构建时的原始盒(扩展前)。 */
	originalBox: PixelBox;
}

export interface LayoutViolation {
	id: string;
	kind: 'overlap' | 'occludes-image' | 'occludes-preserved' | 'out-of-page';
	otherId?: string;
	/** 新增侵入面积 (px²),越页时为越出面积。 */
	area: number;
}

function inter(a: PixelBox, b: PixelBox): number {
	const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
	const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
	return w > 0 && h > 0 ? w * h : 0;
}

function outOfPageArea(box: PixelBox, pageW: number, pageH: number): number {
	const inside: PixelBox = { left: 0, top: 0, width: pageW, height: pageH };
	return Math.max(0, box.width * box.height - inter(box, inside));
}

export interface AuditObstacles {
	images: PixelBox[];
	/** preserve 块/未替换几何块的原始盒(id → 盒)。 */
	preserved: { id: string; box: PixelBox }[];
}

/**
 * 复核已放置的翻译块。容差:新增侵入 > max(12px², 2% × 较小盒面积) 才算
 * 违例——低于它的是渲染取整噪声。返回按新增面积降序(先修最严重的)。
 */
export function auditPlacedBoxes(placed: AuditBox[], obstacles: AuditObstacles, pageW: number, pageH: number): LayoutViolation[] {
	const out: LayoutViolation[] = [];
	const tol = (a: PixelBox, b: PixelBox): number => Math.max(12, 0.02 * Math.min(a.width * a.height, b.width * b.height));
	const growth = (p: AuditBox): number => p.box.width * p.box.height - p.originalBox.width * p.originalBox.height;

	// 1. 翻译块互相压盖:归责给扩展得更多的一方。
	for (let i = 0; i < placed.length; i++) {
		for (let j = i + 1; j < placed.length; j++) {
			const a = placed[i]!;
			const b = placed[j]!;
			const added = inter(a.box, b.box) - inter(a.originalBox, b.originalBox);
			if (added > tol(a.box, b.box)) {
				const offender = growth(a) >= growth(b) ? a : b;
				const other = offender === a ? b : a;
				out.push({ id: offender.id, kind: 'overlap', otherId: other.id, area: added });
			}
		}
	}
	// 2. Absolute image intersection: source union-box overlap is not permission to paint.
	for (const p of placed) {
		for (const img of obstacles.images) {
			const added = inter(p.box, img);
			if (added > tol(p.box, img)) {
				out.push({ id: p.id, kind: 'occludes-image', area: added });
			}
		}
	}
	// 3. 压住 preserve 区域(数据单元格保留的是原文位图,被盖住 = 数据消失)。
	for (const p of placed) {
		for (const keep of obstacles.preserved) {
			if (keep.id === p.id) {
				continue;
			}
			const added = inter(p.box, keep.box) - inter(p.originalBox, keep.box);
			if (added > tol(p.box, keep.box)) {
				out.push({ id: p.id, kind: 'occludes-preserved', otherId: keep.id, area: added });
			}
		}
	}
	// 4. 越页(扩展本身有 0.9/0.95 页界,这里守的是所有路径的总闸)。
	for (const p of placed) {
		const added = outOfPageArea(p.box, pageW, pageH) - outOfPageArea(p.originalBox, pageW, pageH);
		if (added > 12) {
			out.push({ id: p.id, kind: 'out-of-page', area: added });
		}
	}
	return out.sort((a, b) => b.area - a.area);
}

/**
 * 单条违例按**当前**几何重算是否仍然成立 (2.0.10, 审核 P3) — pure。
 *
 * 整轮处置基于处置前的违例快照: overlap 归责给扩展更多的一方,同轮内先
 * 处置的 offender 收缩后,归责给后处置者的那条重叠可能已经消失 —— 但它仍
 * 按陈旧违例被处置,只有靠扩展才放得下的块被 clearMask+abandoned **永久**
 * 回退成英文。pmGeometryAudit 在处置每个 offender 前用本函数重验,已低于
 * 容差的违例跳过。offender 或 counterpart 已不在 placed(本轮被回退)时视
 * 为不成立。
 */
export function violationStillPresent(v: LayoutViolation, placed: AuditBox[], obstacles: AuditObstacles, pageW: number, pageH: number): boolean {
	const tol = (a: PixelBox, b: PixelBox): number => Math.max(12, 0.02 * Math.min(a.width * a.height, b.width * b.height));
	const selves = placed.filter(p => p.id === v.id);
	if (v.kind === 'overlap') {
		const others = placed.filter(p => p.id === v.otherId);
		return selves.some(self =>
			others.some(other => self !== other && inter(self.box, other.box) - inter(self.originalBox, other.originalBox) > tol(self.box, other.box))
		);
	}
	if (selves.length > 1) {
		return selves.some(self => violationStillPresent(v, [self], obstacles, pageW, pageH));
	}
	const self = selves[0];
	if (!self) {
		return false; // offender 本轮已被回退/放弃
	}
	switch (v.kind) {
		case 'occludes-image':
			return obstacles.images.some((img) => {
				const added = inter(self.box, img);
				return added > tol(self.box, img);
			});
		case 'occludes-preserved': {
			const keep = obstacles.preserved.find(k => k.id === v.otherId);
			if (!keep) {
				return false;
			}
			const added = inter(self.box, keep.box) - inter(self.originalBox, keep.box);
			return added > tol(self.box, keep.box);
		}
		case 'out-of-page': {
			const added = outOfPageArea(self.box, pageW, pageH) - outOfPageArea(self.originalBox, pageW, pageH);
			return added > 12;
		}
	}
}

/**
 * 提交前的单块几何闸 (2.2.3, 计划 第三批 item4 · 页面级原子提交) — pure。
 *
 * 与 `auditPlacedBoxes` **同一套**「新增侵入 > 容差」判据,但在一个块被**揭示
 * 之前**核验:它当前盒(可能已扩展)相对**已提交**的其它翻译块、真实图形、
 * preserve 区、页界,是否新增违例。true = 会违例、不该揭示。
 *
 * 为什么需要它:扩展避让(computeExpansionAllowance)只看遮挡物近边启发式,
 * 挡不住「两个相邻块先后扩进同一片空白而互相压盖」——旧流程靠末端审计事后
 * 回退,于是那个块**显示了又被抽走**(闪烁/发花)。把同一判据前移到提交前,
 * 揭示出去的块都是预先校验过的,末端审计退化为几乎无事可做的安全网。
 *
 * 非扩展块(box === originalBox)对每一项的「新增侵入」恒为 0 → 恒通过,所以
 * 首屏原字号揭示不受影响,只有扩展盒才会被这道闸拦下。
 */
export function boxNewlyViolates(self: AuditBox, committedOthers: AuditBox[], obstacles: AuditObstacles, pageW: number, pageH: number): boolean {
	const tol = (a: PixelBox, b: PixelBox): number => Math.max(12, 0.02 * Math.min(a.width * a.height, b.width * b.height));
	for (const o of committedOthers) {
		if (o.id === self.id) {
			continue;
		}
		const added = inter(self.box, o.box) - inter(self.originalBox, o.originalBox);
		if (added > tol(self.box, o.box)) {
			return true;
		}
	}
	for (const img of obstacles.images) {
		const added = inter(self.box, img);
		if (added > tol(self.box, img)) {
			return true;
		}
	}
	for (const keep of obstacles.preserved) {
		if (keep.id === self.id) {
			continue;
		}
		const added = inter(self.box, keep.box) - inter(self.originalBox, keep.box);
		if (added > tol(self.box, keep.box)) {
			return true;
		}
	}
	const addedOut = outOfPageArea(self.box, pageW, pageH) - outOfPageArea(self.originalBox, pageW, pageH);
	return addedOut > 12;
}

// ---- 提取级盒重叠裁剪 (2.6.0) ----------------------------------------------

export interface ClipCandidate {
	id: string;
	box: PixelBox;
	/** 该块的行矩形 (px)。 */
	lineBoxes: PixelBox[];
}

/**
 * 提取级盒重叠的裁剪计划 (2.6.0, radiology2023 p4/p9 实证)。
 *
 * L 形图注 (首行横贯图宽、尾行只占一栏) 的联合外接盒斜压进邻栏正文的盒里:
 * 两块的【行矩形】互不相交,但译文 div 按外接盒铺排,注文译文直接叠印在
 * 未遮罩的正文原文上。审计规则只报"新增"侵入,对原始盒自带的重叠天生失明。
 *
 * 处置: 盒级重叠显著 (> max(144px², 5% × 较小盒)) 而【一方的行矩形基本不进
 * 重叠区】(< 15% 重叠面积) 的块对,把那一方沿损失最小的边裁掉重叠区。裁剩
 * 的盒必须仍可排版 (宽 ≥ 40px、高 ≥ 12px),否则不裁。返回 id → 裁后盒。
 */
export function planOverlapClips(blocks: ClipCandidate[]): Map<string, PixelBox> {
	const out = new Map<string, PixelBox>();
	const boxOf = (b: ClipCandidate): PixelBox => out.get(b.id) ?? b.box;
	for (let i = 0; i < blocks.length; i++) {
		for (let j = i + 1; j < blocks.length; j++) {
			const a = blocks[i]!;
			const b = blocks[j]!;
			const boxA = boxOf(a);
			const boxB = boxOf(b);
			const ov = inter(boxA, boxB);
			if (ov <= Math.max(144, 0.05 * Math.min(boxA.width * boxA.height, boxB.width * boxB.height))) {
				continue;
			}
			const left = Math.max(boxA.left, boxB.left);
			const top = Math.max(boxA.top, boxB.top);
			const zone: PixelBox = {
				left,
				top,
				width: Math.min(boxA.left + boxA.width, boxB.left + boxB.width) - left,
				height: Math.min(boxA.top + boxA.height, boxB.top + boxB.height) - top
			};
			const coverA = a.lineBoxes.reduce((s, lr) => s + inter(lr, zone), 0);
			const coverB = b.lineBoxes.reduce((s, lr) => s + inter(lr, zone), 0);
			const [target, targetBox] = coverA <= coverB ? [a, boxA] : [b, boxB];
			if (Math.min(coverA, coverB) > ov * 0.15) {
				continue; // 双方的行都真在重叠区里 —— 不是提取级形态
			}
			const candidates: PixelBox[] = [
				{ ...targetBox, width: zone.left - targetBox.left },
				{
					left: zone.left + zone.width,
					top: targetBox.top,
					width: targetBox.left + targetBox.width - (zone.left + zone.width),
					height: targetBox.height
				},
				{ ...targetBox, height: zone.top - targetBox.top },
				{
					left: targetBox.left,
					top: zone.top + zone.height,
					width: targetBox.width,
					height: targetBox.top + targetBox.height - (zone.top + zone.height)
				}
			].filter(c => c.width >= 40 && c.height >= 12);
			if (!candidates.length) {
				continue;
			}
			candidates.sort((x, y) => y.width * y.height - x.width * x.height);
			out.set(target.id, candidates[0]!);
		}
	}
	return out;
}

/** Largest rectangular text area left after subtracting image obstacles.
 * Conservative fixed-page fallback: keeps all text, letting the fit pipeline
 * route overflow to the full translation view rather than painting on images.
 */
export function imageSafeBox(box: PixelBox, images: PixelBox[]): PixelBox | null {
	let candidates = [box];
	for (const img of images) {
		candidates = candidates.flatMap(b => {
			if (inter(b, img) === 0) return [b];
			const right = b.left + b.width, bottom = b.top + b.height;
			return [
				{ ...b, width: Math.max(0, img.left - b.left) },
				{ ...b, left: Math.max(b.left, img.left + img.width), width: Math.max(0, right - Math.max(b.left, img.left + img.width)) },
				{ ...b, height: Math.max(0, img.top - b.top) },
				{ ...b, top: Math.max(b.top, img.top + img.height), height: Math.max(0, bottom - Math.max(b.top, img.top + img.height)) }
			].filter(r => r.width > 0 && r.height > 0);
		});
		// Remove duplicate/contained candidates without dropping a potential optimum.
		candidates = candidates.filter((a, i, all) =>
			!all.some((b, j) =>
				j !== i
				&& b.left <= a.left && b.top <= a.top
				&& b.left + b.width >= a.left + a.width && b.top + b.height >= a.top + a.height
				&& (b.width * b.height > a.width * a.height || j < i)
			)
		);
	}
	return candidates.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
}

/** Disjoint horizontal bands, in reading order, covering all image-free space. */
export function imageSafeRegions(box: PixelBox, images: PixelBox[]): PixelBox[] {
	const touching = images.filter(i => inter(box, i) > 0);
	if (!touching.length) return [box];
	const ys = [
		...new Set([box.top, box.top + box.height, ...touching.flatMap(i => [Math.max(box.top, i.top), Math.min(box.top + box.height, i.top + i.height)])])
	].sort((a, b) => a - b);
	const result: PixelBox[] = [];
	for (let n = 0; n < ys.length - 1; n++) {
		const top = ys[n]!, bottom = ys[n + 1]!;
		let intervals: [number, number][] = [[box.left, box.left + box.width]];
		for (const img of touching.filter(i => i.top < bottom && i.top + i.height > top)) {
			intervals = intervals.flatMap(([l, r]): [number, number][] =>
				img.left >= r || img.left + img.width <= l ?
					[[l, r]] :
					[[l, Math.max(l, img.left)], [Math.min(r, img.left + img.width), r]].filter(([a, b]) => b! > a!) as [number, number][]
			);
		}
		for (const [left, right] of intervals) {
			const previous = [...result].reverse().find(p => p.left === left && p.width === right - left && p.top + p.height === top);
			if (previous) previous.height += bottom - top;
			else result.push({ left, top, width: right - left, height: bottom - top });
		}
	}
	return result.sort((a, b) => a.top - b.top || a.left - b.left);
}

/** Reserve neighbouring source ink even when subtraction leaves only one band.
 * `undefined` means the original rectangle is safe. An empty array means no
 * translation can be placed here; it must stay original. Neither case may be
 * inferred from the number of surviving bands alone.
 */
export function sourcePlacementFlow(region: PixelBox, sourceBands: PixelBox[], obstacles: PixelBox[], fontPx: number, minSize: number): PixelBox[] | undefined {
	const rectangular =
		sourceBands.every(b =>
			b.top >= region.top - .5
			&& b.top + b.height <= region.top + region.height + .5
			&& b.left >= region.left - .5 && b.left + b.width <= region.left + region.width + .5
			&& Math.abs(b.left - region.left) <= fontPx * 1.5
		) && !obstacles.some(b => inter(region, b) > 0);
	const safe = (sourceBands.length > 1 && !rectangular ? sourceBands : [region]).flatMap(b => imageSafeRegions(b, obstacles)).filter(b =>
		b.width >= minSize && b.height >= minSize
	);
	const only = safe[0];
	const unchanged = safe.length === 1 && only !== undefined && (['left', 'top', 'width', 'height'] as const).every(k => Math.abs(only[k] - region[k]) < .01);
	return unchanged ? undefined : safe;
}

/** Split without loss; measurement is provided by the actual renderer/font. */
export function flowText<T>(text: string, regions: T[], fits: (text: string, region: T, index: number, offset: number) => boolean): string[] | null {
	const chars = Array.from(text), parts: string[] = [];
	let offset = 0;
	for (let i = 0; i < regions.length; i++) {
		const start = chars.slice(0, offset).join('').length;
		const remaining = chars.slice(offset).join('');
		// Try the complete remaining paragraph before binary searching prefixes.
		// This avoids unnecessary fragmentation when the main band already fits.
		if (remaining && fits(remaining, regions[i]!, i, start)) {
			parts.push(remaining);
			offset = chars.length;
			while (parts.length < regions.length) parts.push('');
			break;
		}
		let lo = 0, hi = chars.length - offset;
		while (lo < hi) {
			const mid = Math.ceil((lo + hi) / 2);
			if (fits(chars.slice(offset, offset + mid).join(''), regions[i]!, i, start)) lo = mid; else hi = mid - 1;
		}
		// 5.0 (联网校验 3278 "10. Zhan|g X"): a piece must not end inside a Latin
		// word or number. Back off to the last break opportunity when there is one;
		// a single unbreakable token (a long URL) keeps the measured cut.
		if (lo > 0 && offset + lo < chars.length && WORD_CHAR.test(chars[offset + lo - 1]!) && WORD_CHAR.test(chars[offset + lo]!)) {
			let k = lo;
			while (k > 0 && WORD_CHAR.test(chars[offset + k - 1]!)) k--;
			if (k > 0 && fits(chars.slice(offset, offset + k).join(''), regions[i]!, i, start)) lo = k;
		}
		parts.push(chars.slice(offset, offset + lo).join(''));
		offset += lo;
	}
	return offset === chars.length ? parts : null;
}
const WORD_CHAR = /[A-Za-z0-9\u00C0-\u024F]/;

/** Recover the available bands of an L-shaped source paragraph, including vector figures. */
export function sourceFlowRegions(lines: PixelBox[], fontPx: number): PixelBox[] {
	// PDF font switches split one printed line into runs. Rejoin only gaps
	// smaller than one em on the same baseline; actual column gutters remain.
	const joined: PixelBox[] = [];
	for (const line of [...lines].sort((a, b) => a.top - b.top || a.left - b.left)) {
		const prev = joined[joined.length - 1];
		if (
			prev && Math.abs(prev.top - line.top) < fontPx * .2 && Math.abs(prev.height - line.height) < fontPx * .2
			&& line.left >= prev.left && line.left - (prev.left + prev.width) <= fontPx
		) {
			prev.width = Math.max(prev.left + prev.width, line.left + line.width) - prev.left;
			prev.height = Math.max(prev.top + prev.height, line.top + line.height) - prev.top;
		} else joined.push({ ...line });
	}
	lines = joined;
	const sortedX = [...lines].sort((a, b) => a.left - b.left);
	let right = sortedX[0] ? sortedX[0].left + sortedX[0].width : 0;
	for (let i = 1; i < sortedX.length; i++) {
		const line = sortedX[i]!;
		if (line.left - right > fontPx) {
			const leftLines = sortedX.slice(0, i), rightLines = sortedX.slice(i);
			const overlap = Math.min(Math.max(...leftLines.map(l => l.top + l.height)), Math.max(...rightLines.map(l => l.top + l.height)))
				- Math.max(Math.min(...leftLines.map(l => l.top)), Math.min(...rightLines.map(l => l.top)));
			if (leftLines.length >= 2 && rightLines.length >= 2 && overlap > fontPx) {
				return [...sourceFlowRegions(leftLines, fontPx), ...sourceFlowRegions(rightLines, fontPx)];
			}
		}
		right = Math.max(right, line.left + line.width);
	}
	const groups: PixelBox[] = [];
	for (const line of [...lines].sort((a, b) => a.top - b.top || a.left - b.left)) {
		const previous = groups[groups.length - 1];
		if (
			!previous || previous.left - line.left > fontPx * 0.75 || Math.abs(line.left - previous.left) > fontPx * 2
			|| line.left + line.width > previous.left + previous.width + fontPx * 2
		) groups.push({ ...line });
		else {
			const right = Math.max(previous.left + previous.width, line.left + line.width);
			const bottom = Math.max(previous.top + previous.height, line.top + line.height);
			previous.left = Math.min(previous.left, line.left);
			previous.width = right - previous.left;
			previous.height = bottom - previous.top;
		}
	}
	// A list marker can extend the previous band to a row whose text starts a
	// new band. Give earlier bands ownership of shared space; never count or
	// render the same area twice. Subtraction preserves the union and gutters.
	const disjoint: PixelBox[] = [];
	for (const group of groups) disjoint.push(...imageSafeRegions(group, disjoint));
	return disjoint;
}
