/**
 * 句末判定 (5.2 从 continuationRequest 拆出,供免费引擎切分共用, 审核 C-P1-3):
 * 一个 "." 什么时候**不是**句末 —— 缩写、首字母、et al.、Fig. 2 等。
 * Pure.
 */

const SENTENCE_STARTER =
	/^(?:A|An|The|This|That|These|Those|It|We|They|He|She|Our|However|Therefore|Furthermore|Moreover|Nevertheless|In|For|After|Before|When|No|Neither|All|There|Both|Each|Results|Methods|Conclusions?|Discussion)\b/;

/** The "." at `index` (its closers end at `end`) ends an abbreviation, not a sentence. */
export function abbreviation(text: string, index: number, end: number): boolean {
	const after = text.slice(end).trimStart(), before = text.slice(0, index + 1);
	if (!after) return false;
	if (/^[A-Za-z]\./.test(text.slice(index + 1))) return true;
	if (/\b(?:i\.e|e\.g|viz|cf|vs|resp)\.$/i.test(before)) return true;
	if (/\b(?:figs?|eqs?|refs?|secs?|vols?|nos?|pp?|chaps?|arts?|apps?|suppl)\.$/i.test(before) && /^[([]?(?:[A-Z]?\d|[IVX]+\b|[A-Z]\b)/.test(after)) {
		return true;
	}
	const name = !SENTENCE_STARTER.test(after)
		&& /^(?:(?:[A-Z]\.)\s*)*(?:[A-Z][\p{Ll}\p{M}'’\-]+|(?:van|von|de|del|da|di)\s+[A-Z][\p{Ll}\p{M}'’\-]+)/u.test(after);
	if (name && (/\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St)\.$/i.test(before) || /\b[A-Z]\.$/.test(before))) return true;
	return /^[\p{Ll}\p{N},;:]/u.test(after)
		&& (/\b(?:et\s+al|etc|approx|ca|Inc|Ltd|Co|Ph\.D|M\.D|B\.Sc|M\.Sc|D\.Phil)\.$/i.test(before) || /(?:\b[A-Za-z]\.){2,}$/.test(before));
}
