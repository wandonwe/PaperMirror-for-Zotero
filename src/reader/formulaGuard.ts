/**
 * Formula / fragile-token protection. Pure module (unit-tested).
 *
 * Replaces content that must not be altered by the translator (math runs,
 * inline equations with heavy symbol density) with stable placeholders, and
 * restores them afterwards. DOIs, URLs, numbers, units, citation markers are
 * left inline (models keep them; the prompt also forbids changing them) —
 * placeholders are reserved for runs the model is likely to mangle.
 */

import type { PlaceholderEntry } from '../types/models';
import { stripStyleMarkers } from './styleRuns';

const PLACEHOLDER_PREFIX = '⟦PM'; // ⟦PM0⟧
const PLACEHOLDER_SUFFIX = '⟧';

export function makePlaceholder(index: number): string {
	return `${PLACEHOLDER_PREFIX}${index}${PLACEHOLDER_SUFFIX}`;
}

const MATH_SYMBOLS = /[∑∏∫√∞≈≠≤≥±×÷∂∇∈∉⊂⊃∪∩⇒⇔→←↔αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΦΨΩ]/;

/** A token is "mathy" if dense in symbols/digits/operators and short on words. */
export function isFormulaRun(run: string): boolean {
	const trimmed = run.trim();
	if (trimmed.length < 3) {
		return false;
	}
	// A comparison sign does not make the surrounding sentence a formula.
	// Explicit LaTeX is handled separately; heuristic matches must contain
	// variables, operators and units, not natural-language instructions.
	const mathWords = new Set([
		'sin',
		'cos',
		'tan',
		'cot',
		'sec',
		'csc',
		'log',
		'exp',
		'lim',
		'max',
		'min',
		'det',
		'mod',
		'sqrt',
		'mmHg',
		'mol',
		'mmol',
		'cm',
		'mm',
		'mL',
		'ml',
		'kg',
		'mg',
		'ms'
	]);
	if (/[一-鿿]/.test(trimmed) || (trimmed.match(/[A-Za-z]+/g) ?? []).some(word => /[a-z]{3}/.test(word) && !mathWords.has(word))) {
		return false;
	}
	if (MATH_SYMBOLS.test(trimmed)) {
		return true;
	}
	const symbolish = (trimmed.match(/[=+\-*/^_(){}[\]|<>~]/g) ?? []).length;
	const letters = (trimmed.match(/[a-zA-Z一-鿿]/g) ?? []).length;
	const words = trimmed.split(/\s+/).filter(w => /^[a-zA-Z]{3,}$/.test(w)).length;
	return symbolish >= 3 && symbolish >= letters / 2 && words <= 1;
}

/**
 * Explicitly delimited math (LaTeX $...$, \(...\), \[...\]) is ALWAYS
 * protected — the delimiters are an unambiguous author signal.
 */
const DELIMITED_PATTERNS: RegExp[] = [/\$[^$]{1,200}\$/g, /\\\((?:[^\\]|\\[^)]){1,200}\\\)/g, /\\\[(?:[^\\]|\\[^\]]){1,200}\\\]/g];

/**
 * 引用标记与统计量保护 (参照 retain-pdf 的类型化占位符思路): these runs must
 * reach the output byte-identical, and they are ALSO what used to poison the
 * "疑似未翻译" ratio check — a stats-dense line keeps its numerals and Latin
 * abbreviations in a perfect translation, scored low, and was rejected back to
 * English (斑马纹的一半成因). Masked before the request, they neither tempt the
 * model nor count against the prose-only validation.
 *
 * Deliberately conservative shapes only:
 *  - bracketed numeric citations  [12] [1,3–5] [4-6, 9]
 *  - p-values                     p < 0.001   P=.02
 *  - confidence intervals         95% CI: 0.71–0.94  (95% CI 1.2 to 3.4)
 *  - mean ± deviation             34.2 ± 5.1
 *  - sample sizes                 n = 342
 */
// A statistic owns complete numeric operands: sign, leading decimal and
// scientific exponent travel with the value rather than remaining beside a
// placeholder where a translator could mistake them for prose punctuation.
const STAT_MANTISSA = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)`;
const STAT_EXPONENT = String.raw`(?:[eE]\s*[-+−]?\s*\d+|[×x·⋅*]\s*10\s*(?:\^\s*)?(?:[-+−]\s*\d+|\d+|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))`;
const STAT_NUMBER = String.raw`(?:[-+−]\s*)?${STAT_MANTISSA}(?:\s*${STAT_EXPONENT})?`;
const STAT_COUNT = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)`;
const CITATION_STAT_PATTERNS: RegExp[] = [
	/\[\d{1,3}(?:\s*[,;–—-]\s*\d{1,3}){0,8}\]/g,
	// 圆括号数字引用 (1) (2–4) (1,5–7) — Radiology 等刊风格 (1.1.4 字段修复:
	// 引言段全是这种引用,不掩蔽则忠实译文里全保留为拉丁字符,把"疑似未翻译"
	// 验收比率顶爆 → 整段 unrecovered)。仅纯数字+分隔符,不碰 (Smith et al.)。
	/\(\d{1,3}(?:\s*[,;–—-]\s*\d{1,3}){0,8}\)/g,
	new RegExp(String.raw`\b[Pp]\s*[<>=≤≥]\s*${STAT_NUMBER}`, 'g'),
	new RegExp(String.raw`\b\d{1,2}(?:\.\d+)?%\s*CIs?\s*[:=,]?\s*${STAT_NUMBER}\s*(?:[–—-]|to)\s*${STAT_NUMBER}`, 'g'),
	new RegExp(String.raw`${STAT_NUMBER}\s*±\s*${STAT_NUMBER}`, 'g'),
	new RegExp(String.raw`\b[nN]\s*=\s*${STAT_COUNT}`, 'g')
];

/**
 * 标识保护 (2.12.13):邮箱、网址、DOI、临床试验注册号。这些必须逐字节到达输出 ——
 * 以前含邮箱的整格/整句被"保留",现在句子照常翻译,只有标识本身被掩蔽。
 * 顺序排在引用/统计量之后、启发式公式之前;网址里的 "=" 若先被公式启发式吃掉,
 * 网址就会被切成两半,所以标识必须先于启发式。
 */
const IDENTIFIER_PATTERNS: RegExp[] = [
	/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g,
	/https?:\/\/[^\s<>"')\]]+/gi,
	/\b(?:doi|DOI)\s*[::]?\s*10\.\d{4,9}\/[^\s;,)]+/g,
	/\b10\.\d{4,9}\/[^\s;,)]+/g,
	/\bNCT\d{8}\b/g,
	/\bISRCTN\d{8}\b/g,
	/\bChiCTR[-\w]+\b/g
];

/** Heuristic spans: symbol-dense inline runs, protected only if isFormulaRun. */
const HEURISTIC_PATTERNS: RegExp[] = [
	// e.g. "y = βx + ε" or "P(A|B) = P(B|A)P(A)/P(B)"
	// A decimal dot belongs to the run, including a leading dot in .75≤1;
	// a sentence punctuation dot followed by whitespace cannot start it.
	// Otherwise ". ≈33.6 g" became a token for ". ≈33" plus unprotected ".6 g".
	/(?:\.(?=\d)|[^\s,。;；.!?])(?:[^,。;；.!?]|\.(?=\d)){0,80}?[=≈≠≤≥](?:[^,。;；.!?]|\.(?=\d)){1,120}/g
];

export interface ProtectResult {
	text: string;
	placeholders: PlaceholderEntry[];
}

export function protectFormulas(text: string, extraLiterals: string[] = []): ProtectResult {
	const placeholders: PlaceholderEntry[] = [];
	let out = text;
	// 碰撞规避 (参照 BabelDOC il_translator.py::create_formula_placeholder:
	// 生成占位符前扫描原文,命中则跳号重试)。原文自带 ⟦PMn⟧ 字样时:签发序号
	// 从最大已有号之后开始,且把这些字样本身当易碎字面量掩蔽——否则同号 token
	// 会与原文串号(restore 把原文字样误换成公式),清单校验也会把它判成幻觉。
	let index = 0;
	const preexisting = [...new Set(text.match(TOKEN_RE) ?? [])];
	for (const t of preexisting) {
		const n = Number(t.slice(PLACEHOLDER_PREFIX.length, t.length - PLACEHOLDER_SUFFIX.length));
		if (Number.isFinite(n) && n >= index) {
			index = n + 1;
		}
	}
	const mask = (match: string): string => {
		const token = makePlaceholder(index++);
		placeholders.push({ token, original: match });
		return token;
	};
	/** Mask every occurrence of a verbatim literal (indexOf, no regex escaping). */
	const maskLiteral = (source: string, literal: string): string => {
		let next = '';
		let rest = source;
		for (;;) {
			const at = rest.indexOf(literal);
			if (at < 0) {
				next += rest;
				break;
			}
			next += rest.slice(0, at) + mask(literal);
			rest = rest.slice(at + literal.length);
		}
		return next;
	};
	for (const literal of preexisting) {
		out = maskLiteral(out, literal);
	}
	for (const pattern of DELIMITED_PATTERNS) {
		out = out.replace(pattern, mask);
	}
	// 标识 (2.12.13):邮箱/网址/DOI/注册号先于不译词与启发式公式掩蔽。
	for (const pattern of IDENTIFIER_PATTERNS) {
		out = out.replace(pattern, mask);
	}
	// 不译词列表 (user "do not translate" literals): masked like formulas, which
	// is far more reliable than asking the prompt nicely. Longest first so a
	// literal that contains another is masked whole.
	for (const literal of [...extraLiterals].sort((a, b) => b.length - a.length)) {
		const t = literal.trim();
		if (t.length < 2) {
			continue;
		}
		out = maskLiteral(out, t);
	}
	// 中位数[IQR] 不当引用 (2.5.12, wu2026 摘要实证): "5 [4, 5] vs. 3 [3, 4]"
	// 是 Likert 中位数与四分位距,精确命中数字引用的形状 —— 一段摘要里被掩成
	// 十几个占位符,模型必然错排,清单校验一遍遍否掉本可翻译的输出,整段
	// unrecovered 留英。判别: 引用括号跟在【词】后 ("outcomes [8, 9]"),从不
	// 紧跟裸数字;前邻非空白字符是数字的括号组是数据,不掩。只对方/圆括号引用
	// 两式生效 (数组前两项),p 值/CI/±/n= 等统计式无此歧义,照旧全掩。
	const precededByDigit = (source: string, at: number): boolean => {
		let i = at - 1;
		while (i >= 0 && /\s/.test(source[i]!)) {
			i--;
		}
		return i >= 0 && /[0-9]/.test(source[i]!);
	};
	CITATION_STAT_PATTERNS.forEach((pattern, k) => {
		out = out.replace(pattern, (match, offset: number, whole: string) => {
			if (k < 2) return precededByDigit(whole, offset) ? match : mask(match);
			const before = whole.slice(0, offset), after = whole.slice(offset + match.length);
			// Unsupported locale/grouping or exponent syntax stays entirely
			// inline. A partial numeric token is less safe than no token.
			const splitStart = /^[-+−.\d]/.test(match) && /[\d.,−–—+-]$/.test(before);
			const splitEnd = /^(?:[.,]\d|\d|[eE](?:[-+−\d\s]|$)|[×·⋅*^⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]|x\s*10)/.test(after.trimStart());
			return splitStart || splitEnd ? match : mask(match);
		});
	});
	for (const pattern of HEURISTIC_PATTERNS) {
		out = out.replace(pattern, (match, offset: number, whole: string) => {
			// Commas remain formula separators. If a candidate starts/ends
			// inside a grouped/locale number, leave it inline rather than issue
			// a token for only part of the value (e.g. x≈1,234.5).
			const before = whole.slice(0, offset), after = whole.slice(offset + match.length);
			const splitNumber = (/^\d/.test(match) && /\d[.,]?$/.test(before)) || (/\d$/.test(match) && /^(?:[.,]\d|\d)/.test(after));
			if (splitNumber || !isFormulaRun(match)) {
				return match;
			}
			return mask(match);
		});
	}
	return { text: out, placeholders };
}

const TOKEN_RE = /⟦PM\d+⟧/g;

/**
 * 幻觉占位符变体归一 (参照 BabelDOC il_translator.py 的预编译幻觉占位符正则
 * 思路)。模型偶发把 ⟦PM1⟧ 写成 【PM1】、[PM1]、[[PM1]]、⟦ PM1 ⟧、全角数字
 * 或大小写混写——这些变体清单校验数不到(判丢失→白白重试),restore 换不掉
 * (残留进译文)。归一规则刻意保守:
 *  - 仅当该号在已签发清单内才改写(未签发的变体留给残留规则,那才是真幻觉);
 *  - 仅当正规形不在文本中才改写(避免归一出重复 token → 公式被复制);
 *  - 每号只归一第一处(同号多余出现同样留给残留规则)。
 */
const VARIANT_RE = /(?:⟦|\[\[|\[|【)\s*[PpＰ]\s*[MmＭ]\s*([0-9０-９]{1,4})\s*(?:⟧|\]\]|\]|】)/g;

function toAsciiDigits(s: string): string {
	return s.replace(/[０-９]/g, d => String('０１２３４５６７８９'.indexOf(d)));
}

export function normalizePlaceholderVariants(text: string, placeholders: PlaceholderEntry[]): string {
	if (!placeholders.length || !/[PpＰ]/.test(text)) {
		return text;
	}
	const issued = new Set(placeholders.map(p => p.token));
	const done = new Set<string>();
	return text.replace(VARIANT_RE, (whole, digits: string) => {
		const canonical = makePlaceholder(Number(toAsciiDigits(digits)));
		if (whole === canonical || !issued.has(canonical) || text.includes(canonical) || done.has(canonical)) {
			return whole;
		}
		done.add(canonical);
		return canonical;
	});
}

/**
 * Prose-only view of a text: protectable runs (math, citations, statistics)
 * and placeholder tokens removed. This is what the translated-or-not checks
 * should score — the stats are identical in source and translation BY DESIGN,
 * so counting them as "untranslated Latin" only produces false rejections.
 */
const stripCache = new Map<string, string>();
export function stripProtectable(text: string): string {
	// 样式标记 (⟦b⟧ 等, styleRuns.ts) 同样不属于"散文":所有译文质量判定
	// (looksTranslated / residue / risk) 经此函数,统一在这里剥掉。
	// 记忆化 (最终审核 P2): 同一段在校验/打捞/残留链里会被剥 3–6 次,
	// protectFormulas 的正则代价不小;FIFO 上限 500 防增长。
	const hit = stripCache.get(text);
	if (hit !== undefined) {
		return hit;
	}
	const out = protectFormulas(stripStyleMarkers(text)).text.replace(TOKEN_RE, ' ');
	if (stripCache.size >= 500) {
		stripCache.delete(stripCache.keys().next().value!);
	}
	stripCache.set(text, out);
	return out;
}

/**
 * 公式密集风险评分 — 移植自 RetainPDF `segment_risk.py::formula_risk_score`
 * 的可移植部分 (https://github.com/wxyhgk/retain-pdf, MIT License,
 * Copyright (c) 2026 RetainPDF contributors — 全文见 THIRD-PARTY-NOTICES.md). 高分的块正是模型最容易在批处理里搞砸的块(定义句、公式
 * 密集、占位符前置),它们应当走单块慢道。触发短语、阈值与加分值照搬原实现;
 * 依赖其内部分段计划的项目跳过。
 */
const FORMULA_RISK_TRIGGER_PHRASES = [
	'abbreviated as',
	'defined as',
	'denoted as',
	'is defined as',
	'can be defined as',
	'where ',
	'represented by',
	'expressed as',
	'written as',
	'calculated as',
	'corresponds to',
	'refers to',
	'stands for'
];

export function formulaRiskScore(maskedText: string, placeholderCount: number): number {
	const prose = stripProtectable(maskedText).replace(/\s+/g, ' ').trim();
	const lowered = prose.toLowerCase();
	const density = placeholderCount / Math.max(1, maskedText.length);
	let score = 0;
	if (FORMULA_RISK_TRIGGER_PHRASES.some(p => lowered.includes(p))) {
		score += 3;
	}
	if (placeholderCount >= 4) {
		score += 2;
	}
	if (placeholderCount >= 8) {
		score += 2;
	}
	if (prose.length >= 180) {
		score += 1;
	}
	if (density >= 0.015) {
		score += 1;
	}
	if (density >= 0.03) {
		score += 1;
	}
	// 占位符前置/中置各 +1 (原实现: skeleton 首尾位置判断的简化——token 出现
	// 在文本前 15% 或不在结尾,说明公式嵌在句子里而不是收尾)。
	const firstToken = maskedText.search(/⟦PM\d+⟧/);
	if (firstToken >= 0) {
		if (firstToken <= maskedText.length * 0.15) {
			score += 1;
		}
		const lastToken = maskedText.lastIndexOf('⟦PM');
		if (lastToken >= 0 && lastToken < maskedText.length - 24) {
			score += 1;
		}
	}
	return score;
}

/** 慢道判据 (segment_risk.py): 占位符 ≥4 且风险分 ≥6. */
export function isFormulaDenseRisk(maskedText: string, placeholderCount: number): boolean {
	return placeholderCount >= 4 && formulaRiskScore(maskedText, placeholderCount) >= 6;
}

export interface PlaceholderReport {
	ok: boolean;
	/** Tokens the translation lost entirely (neither ⟦PMn⟧ nor bare PMn). */
	missing: string[];
	/** ⟦PMn⟧-shaped tokens present in the output but never issued. */
	unexpected: string[];
}

/**
 * Inventory check (参照 retain-pdf: placeholder_inventory_mismatch /
 * unexpected_placeholder). ORDER is deliberately NOT checked — the target
 * language may legitimately reorder a citation or formula within the sentence.
 * The bare "PMn" form counts as present (models drop the brackets; restore
 * already handles that form).
 */
export function verifyPlaceholders(text: string, placeholders: PlaceholderEntry[]): PlaceholderReport {
	text = normalizePlaceholderVariants(text, placeholders);
	const missing = placeholders.filter((p) => {
		if (text.includes(p.token)) {
			return false;
		}
		// Same (?![\d.]) boundary as restore: "PM1" present must not be
		// satisfied by "PM10" (审核 P1),也不得被正文里的真实文本 "PM2.5"
		// 满足 (P3, 2.0.10 — 环境/医学论文常见字面量: 旧边界 (?!\d) 不挡
		// 小数点,⟦PM2⟧ 真丢失时被 "PM2.5" 误判为在场,重试被抑制)。
		const bare = p.token.replace(PLACEHOLDER_PREFIX, 'PM').replace(PLACEHOLDER_SUFFIX, '');
		return !new RegExp(`${bare}(?![\\d.])`).test(text);
	}).map(p => p.token);
	const issued = new Set(placeholders.map(p => p.token));
	const unexpected = [...new Set((text.match(TOKEN_RE) ?? []).filter(t => !issued.has(t)))];
	return { ok: !missing.length && !unexpected.length, missing, unexpected };
}

export function restoreFormulas(text: string, placeholders: PlaceholderEntry[]): string {
	let out = normalizePlaceholderVariants(text, placeholders);
	for (const { token, original } of placeholders) {
		out = out.split(token).join(original);
		// Models sometimes drop the brackets; try a bare-number fallback token.
		// (?!\d) boundary (审核 P1): "PM1" is a PREFIX of "PM10"…"PM19" — the
		// old substring replace tore PM10 into original1+"0" whenever a block
		// carried ≥11 placeholders, which citation masking made routine.
		const bare = token.replace(PLACEHOLDER_PREFIX, 'PM').replace(PLACEHOLDER_SUFFIX, '');
		// (?![\d.]) (P3, 2.0.10): 与 verify 同步 —— 裸回退不得把正文 "PM2.5"
		// 的 "PM2" 前缀替换成被掩蔽的公式原文(静默撕坏正文)。
		const bareRe = new RegExp(`${bare}(?![\\d.])`, 'g');
		if (!out.includes(original) && bareRe.test(out)) {
			out = out.replace(bareRe, () => original);
		}
	}
	return out;
}

/** True when all placeholders survived translation (used for validation). */
export function placeholdersIntact(text: string, placeholders: PlaceholderEntry[]): boolean {
	return placeholders.every(p => text.includes(p.token));
}
