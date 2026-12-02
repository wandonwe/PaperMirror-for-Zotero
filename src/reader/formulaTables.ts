/**
 * TRACE P2 (A6) · a "table" that is really an aligned display formula.
 *
 * Display mathematics set in aligned columns (3200, a mathematics book) is
 * found as a table: every operator and sub-expression becomes a cell, the text
 * cells go to the translator one by one, and fragments such as "logSn∗ =" come
 * back unchanged and are marked untranslated. When nearly every cell of a table
 * is a formula fragment, the table is aligned mathematics: its fragment cells
 * are kept in the source language, any sentence among them is still translated. Geometry is untouched, so
 * layout is unchanged.
 */
import type { SourceBlock } from '../types/models';

/** Function names that are not words; a name may run straight into its argument ("logSn", "logb"). */
const MATH_NAMES =
	/\b(?:log|ln|lg|exp|sin|cos|tan|cot|sinh|cosh|tanh|arcsin|arccos|arctan|lim|liminf|limsup|max|min|sup|inf|det|var|cov|mod|arg|deg|dim|ker|gcd|lcm|Pr|tr|sgn|diag|erf)(?![a-z]{2})/g;
/** Short connective words that sit inside displayed formulas. */
const MATH_WORDS = /\b(?:for|all|and|if|or|iff|a\.s|i\.i\.d|as|then|with)\b/gi;
const MATH_CHAR = /[=<>≤≥≠≈∼≃≡∈∉⊂⊆∪∩∑∏∫∂∇∞→←↔⇒⇔±×÷·∗√^_|‖()[\]{}+\-−/\p{Script=Greek}]/u;

/** A cell that is a piece of a formula: no run of three or more Latin letters once function names are taken out. */
export function isFormulaFragment(text: string): boolean {
	const t = text.trim();
	if (!t) return false;
	const rest = t.replace(MATH_NAMES, ' ').replace(MATH_WORDS, ' ');
	// A word: three lower-case letters, or a capital and two lower-case ("tXi" is not one).
	if (/[a-z]{3,}|[A-Z][a-z]{2,}/.test(rest)) return false;
	return MATH_CHAR.test(t) || t.length <= 4;
}

export const FORMULA_TABLE_SHARE = 0.6;
export const MATH_OPERATOR_SHARE = 0.15;
const MATH_OPERATOR = /[=∑∏∫∂∇√→←↔⇒⇔∈∉⊂⊆∪∩≡≈∼]/u;

export function preserveFormulaTables(blocks: SourceBlock[]): SourceBlock[] {
	const groups = new Map<string, SourceBlock[]>();
	for (const b of blocks) {
		if (b.tableId === undefined) continue;
		groups.set(b.tableId, [...(groups.get(b.tableId) ?? []), b]);
	}
	const formulaTables = new Set<string>();
	for (const [id, cells] of groups) {
		const filled = cells.filter(c => c.sourceText.trim());
		if (filled.length < 2) continue;
		const fragments = filled.filter(c => isFormulaFragment(c.sourceText)).length;
		// Mathematics, not data: a data table is full of short numbers too ("67.73 (14.58)", "<0.001",
		// "COR", "BMI (kg/m²)"), so a quarter of its cells must carry an operator of algebra — an
		// equals sign, a sum, an arrow, membership. Comparators and ± are left out: data tables use them.
		const algebra = filled.filter(c => MATH_OPERATOR.test(c.sourceText)).length;
		if (fragments / filled.length >= FORMULA_TABLE_SHARE && algebra / filled.length >= MATH_OPERATOR_SHARE) formulaTables.add(id);
	}
	if (!formulaTables.size) return blocks;
	// Only the fragments are kept in the source language; a sentence set among them ("Adding these n
	// inequalities and using the chain rule, we obtain") is still translated.
	return blocks.map(b =>
		b.tableId !== undefined && formulaTables.has(b.tableId) && isFormulaFragment(b.sourceText)
			? { ...b, translationMode: 'preserve', preserveReason: 'display-formula' }
			: b
	);
}
