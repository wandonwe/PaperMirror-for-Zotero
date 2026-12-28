/**
 * Bold and italic runs inside a paragraph, from the fonts of the PDF's
 * characters. Only the character path sees fonts per glyph; the engine wraps
 * the runs in markers for the translation (trace-pdf/translate/markers).
 */
import type { StyleRun } from 'trace-pdf/translate/markers';
import type { PdfChar } from 'trace-pdf/types/models';

function styleOf(fontName: string | undefined): 'b' | 'i' | null {
	if (!fontName) {
		return null;
	}
	// Bold 优先: "BoldItalic" 按粗体处理(嵌套对儿只会放大丢对概率)。
	if (/bold|black|heavy|semibold/i.test(fontName)) {
		return 'b';
	}
	if (/italic|oblique/i.test(fontName)) {
		return 'i';
	}
	return null;
}

/**
 * 从段落字符序列找出与主导样式不同的粗/斜体 RUN。
 * 保守过滤:≥2 个字母、≤60 字符(超长跨度多半是检测错误)、每段 ≤6 个;
 * 整段同样式不算(那是块级样式,标题加粗已有渲染通道)。
 */
export function detectStyleRuns(chars: PdfChar[]): StyleRun[] {
	if (chars.length < 4) {
		return [];
	}
	const styles = chars.map(c => styleOf(c.fontName));
	const counts = { b: 0, i: 0, n: 0 };
	for (const s of styles) {
		counts[s ?? 'n']++;
	}
	const dominant: 'b' | 'i' | null = counts.b > chars.length * 0.6 ? 'b' : counts.i > chars.length * 0.6 ? 'i' : null;
	const runs: StyleRun[] = [];
	let start = -1;
	let current: 'b' | 'i' | null = null;
	const emit = (from: number, to: number, style: 'b' | 'i'): void => {
		let text = '';
		for (let k = from; k <= to; k++) {
			text += chars[k]!.c ?? '';
			if (chars[k]!.spaceAfter && k < to) {
				text += ' ';
			}
		}
		text = text.trim();
		const letters = (text.match(/[A-Za-z一-鿿]/g) ?? []).length;
		if (letters >= 2 && text.length <= 60 && runs.length < 6) {
			runs.push({ text, style });
		}
	};
	for (let i = 0; i < chars.length; i++) {
		const s = styles[i] === dominant ? null : styles[i]!;
		// 空格不断开 RUN(样式字体的空格常回落到基础字体)。
		const bridging = s === null && current !== null && (chars[i]!.c ?? '') === ' '
			&& i + 1 < chars.length && (styles[i + 1] === current || (styles[i + 1] ?? null) !== dominant && styles[i + 1] === current);
		if (s === current || bridging) {
			continue;
		}
		if (current !== null && start >= 0) {
			emit(start, i - 1, current);
		}
		current = s;
		start = s !== null ? i : -1;
	}
	if (current !== null && start >= 0) {
		emit(start, chars.length - 1, current);
	}
	// 去重(同一术语多次出现按一次处理;标记插入只包第一处)。
	const seen = new Set<string>();
	return runs.filter(r => !seen.has(r.style + r.text) && seen.add(r.style + r.text) !== undefined);
}
