/**
 * TRACE P1.1 · gold annotation format v1 (see docs/eval/SPEC.md).
 *
 * A gold page says, for one extracted page, which text runs form which block,
 * in what order, of what type, and which runs do not matter. It refers to runs
 * by their index in the extracted run list (the same `sid` the pipeline puts on
 * blocks), so it holds numbers and coordinates only — never the paper's text.
 * Not used by the plugin.
 */

export const GOLD_SCHEMA = 'papermirror.gold/1';

export const GOLD_TYPES = ['title', 'heading', 'paragraph', 'list', 'caption', 'table', 'formula', 'reference', 'figure-label', 'other'] as const;
export type GoldType = typeof GOLD_TYPES[number];

export const IGNORE_REASONS = ['furniture', 'figure-text', 'watermark', 'boilerplate', 'rotated-table', 'stray'] as const;
export type IgnoreReason = typeof IGNORE_REASONS[number];

export const REGION_KINDS = ['table', 'figure', 'formula'] as const;
export type RegionKind = typeof REGION_KINDS[number];

type Rect = [number, number, number, number];

export interface GoldBlock {
	/** Unique within the page ("b1", "b2", …). */
	id: string;
	type: GoldType;
	/** Run indices, any order. */
	spans: number[];
	/** False for content that is right to keep in the source language (a formula, an identifier). */
	translate: boolean;
	/**
	 * The block this one continues (the same sentence carried on from another
	 * column or the previous page): "b3" on this page, or "p12:b7" on page 12.
	 */
	continues?: string;
	/** The region this block belongs to (a table cell → its table). */
	region?: string;
}

export interface GoldRegion {
	id: string;
	kind: RegionKind;
	/** PDF user space, [x1, y1, x2, y2], origin bottom-left. */
	bbox: Rect;
}

export interface GoldIgnore {
	spans: number[];
	reason: IgnoreReason;
}

export interface GoldPage {
	schema: typeof GOLD_SCHEMA;
	/** Corpus document id (the PDF file name without .pdf). */
	doc: string;
	/** 1-based page number. */
	page: number;
	/** Which extraction the run indices refer to. */
	extraction: { runs: number; fingerprint: string };
	status: 'prelabel' | 'corrected' | 'reviewed';
	annotatedAt?: string;
	/**
	 * TRACE 6.0 (A3): where the annotation started. Absent: the pipeline's
	 * pre-label. 'blank': no blocks at all, so the pipeline's output could not
	 * anchor it (external review 3.3).
	 */
	start?: 'blank';
	/** Blocks in reading order. */
	blocks: GoldBlock[];
	regions: GoldRegion[];
	/** Runs whose treatment does not count (page furniture, text inside figures, …). */
	ignore: GoldIgnore[];
	/** Free-form remark; must not quote the paper. */
	note?: string;
}

interface Run {
	text: string;
	rect: readonly number[];
}

/**
 * Identity of an extraction without its text: the run count and a hash of the
 * rounded run rectangles and lengths. A different pdf.js or a changed extractor
 * shifts the indices; the fingerprint catches that before scores go wrong.
 */
export function extractionFingerprint(runs: readonly Run[]): string {
	let h = 0x811c9dc5;
	const feed = (n: number) => {
		const s = String(n);
		for (let i = 0; i < s.length; i++) {
			h ^= s.charCodeAt(i);
			h = Math.imul(h, 0x01000193) >>> 0;
		}
		h ^= 0x7c;
		h = Math.imul(h, 0x01000193) >>> 0;
	};
	for (const r of runs) {
		for (const v of r.rect) feed(Math.round(v * 10));
		feed(r.text.length);
	}
	return `fnv1a:${runs.length}:${h.toString(16).padStart(8, '0')}`;
}

/** Runs that carry visible text: the ones a gold page must account for. */
export function visibleRuns(runs: readonly Run[]): number[] {
	return runs.flatMap((r, i) => (r.text.trim() ? [i] : []));
}

/**
 * Checks a gold page. Returns the problems, empty when valid. With `runs`, also
 * checks the indices against the extraction: every visible run is in exactly
 * one block or ignore entry.
 */
export function validateGold(value: unknown, runs?: readonly Run[]): string[] {
	const errors: string[] = [];
	const g = value as Partial<GoldPage> | null;
	if (!g || typeof g !== 'object') return ['not an object'];
	if (g.schema !== GOLD_SCHEMA) errors.push(`schema must be ${GOLD_SCHEMA}`);
	if (typeof g.doc !== 'string' || !g.doc) errors.push('doc missing');
	if (!Number.isInteger(g.page) || g.page! < 1) errors.push('page must be a positive integer');
	if (!g.extraction || !Number.isInteger(g.extraction.runs) || typeof g.extraction.fingerprint !== 'string') errors.push('extraction missing');
	if (!['prelabel', 'corrected', 'reviewed'].includes(g.status as string)) errors.push('status invalid');
	if (!Array.isArray(g.blocks)) errors.push('blocks missing');
	if (!Array.isArray(g.regions)) errors.push('regions missing');
	if (!Array.isArray(g.ignore)) errors.push('ignore missing');
	if (errors.length) return errors;

	const owner = new Map<number, string>();
	const claim = (sid: unknown, by: string) => {
		if (!Number.isInteger(sid) || (sid as number) < 0 || (sid as number) >= g.extraction!.runs) {
			errors.push(`${by}: run ${String(sid)} out of range`);
			return;
		}
		const prev = owner.get(sid as number);
		if (prev) errors.push(`run ${String(sid)} in both ${prev} and ${by}`);
		else owner.set(sid as number, by);
	};
	const regionIds = new Set<string>();
	for (const r of g.regions!) {
		if (!r || typeof r.id !== 'string' || regionIds.has(r.id)) errors.push(`region id ${String(r?.id)} missing or repeated`);
		regionIds.add(r?.id);
		if (!REGION_KINDS.includes(r?.kind)) errors.push(`region ${r?.id}: kind ${String(r?.kind)}`);
		const b = r?.bbox;
		if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite) || !(b[2] > b[0] && b[3] > b[1])) errors.push(`region ${r?.id}: bbox`);
	}
	const blockIds = new Set<string>();
	for (const b of g.blocks!) {
		const id = b?.id;
		if (typeof id !== 'string' || !id || blockIds.has(id)) errors.push(`block id ${String(id)} missing or repeated`);
		blockIds.add(id);
		if (!GOLD_TYPES.includes(b?.type)) errors.push(`block ${id}: type ${String(b?.type)}`);
		if (typeof b?.translate !== 'boolean') errors.push(`block ${id}: translate must be true or false`);
		if (!Array.isArray(b?.spans) || !b.spans.length) errors.push(`block ${id}: no spans`);
		else for (const s of b.spans) claim(s, `block ${id}`);
		if (b?.region !== undefined && !regionIds.has(b.region)) errors.push(`block ${id}: unknown region ${b.region}`);
	}
	for (const b of g.blocks!) {
		const c = b?.continues;
		if (c === undefined) continue;
		const m = /^(?:p(\d+):)?(\S+)$/.exec(c);
		if (!m) errors.push(`block ${b.id}: continues "${c}"`);
		else if (!m[1] && (!blockIds.has(m[2]!) || m[2] === b.id)) errors.push(`block ${b.id}: continues unknown block ${c}`);
		else if (m[1] && Number(m[1]) >= g.page!) errors.push(`block ${b.id}: continues a later page`);
	}
	g.ignore!.forEach((e, i) => {
		if (!IGNORE_REASONS.includes(e?.reason)) errors.push(`ignore ${i}: reason ${String(e?.reason)}`);
		if (!Array.isArray(e?.spans) || !e.spans.length) errors.push(`ignore ${i}: no spans`);
		else for (const s of e.spans) claim(s, `ignore ${i}`);
	});

	if (runs) {
		if (runs.length !== g.extraction!.runs || extractionFingerprint(runs) !== g.extraction!.fingerprint) {
			errors.push('extraction changed: the run indices no longer refer to the same runs');
		}
		else {
			const missing = visibleRuns(runs).filter(i => !owner.has(i));
			if (missing.length) errors.push(`${missing.length} visible runs in no block or ignore entry (first: ${missing.slice(0, 5).join(', ')})`);
		}
	}
	return errors;
}
