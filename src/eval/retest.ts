/**
 * TRACE P1.3 · which corrected pages a test–retest re-annotates: a seeded,
 * reproducible pick (docs/eval/SPEC.md §6).
 */

/**
 * FNV-1a, then a murmur3 finalizer. Without the finalizer the high bits mostly
 * follow the document id (only the trailing page number differs), so sorting
 * by it grouped the sample by document: 8 of 15 dev pages came from one paper
 * (TRACE 6.0, A3).
 */
export function mixHash(t: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0;
	h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
	return (h ^ (h >>> 16)) >>> 0;
}

/** `n` of the pages, by seeded order; returned in document and page order. */
export function retestSample<T extends { doc: string; page: number }>(pages: readonly T[], n: number): T[] {
	const key = (p: T) => mixHash(`retest:${p.doc}:${p.page}`);
	return [...pages].sort((a, b) => key(a) - key(b)).slice(0, n).sort((a, b) => (a.doc < b.doc ? -1 : a.doc > b.doc ? 1 : a.page - b.page));
}
