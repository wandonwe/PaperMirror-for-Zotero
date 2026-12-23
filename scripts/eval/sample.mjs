#!/usr/bin/env node
/**
 * TRACE P1.4 · picks the documents and pages to annotate (docs/eval/SPEC.md §6).
 *
 *   node scripts/eval/sample.mjs --cache <corpus output dir> [--seed 60] [--per-doc 8] > docs/eval/sample-v1.json
 *
 * Reads the corpus tool's outputs (spans/, confidence/) and writes a manifest
 * of document ids, layout tags and page numbers — no text. Documents named in
 * the plan as known failures go to the dev set (the rules will be tuned on
 * them); the rest are split dev/validation 40/60 within layout × length strata
 * (the validation set was called the blind set until TRACE 6.0).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (n, d) => {
	const i = process.argv.indexOf(`--${n}`);
	return i >= 0 ? process.argv[i + 1] : d;
};
const cache = arg('cache');
if (!cache) {
	console.error('usage: node scripts/eval/sample.mjs --cache <corpus output dir>');
	process.exit(2);
}
const SEED = Number(arg('seed', '60'));
const PER_DOC = Number(arg('per-doc', '8'));
/** Pages the TRACE plan names as known failures (P2.1, P2.3, P2.4, P2.6, P3.5) and limitations. */
const KNOWN = {
	'3384': [8],
	'2757': [3],
	'3386': [3, 9],
	'2721': [2],
	'3098': [12],
	'3064': [10],
	'3285': [3],
	'3276': [3],
	'2699': [9],
	'3278': [6],
	'3200': [641],
	'2897': [15],
	'3145': [20]
};

function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
		return s / 2 ** 32;
	};
}
const hash = t => [...t].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0, 0x811c9dc5);

const PUBLISHERS = [
	['acc', /American College of Cardiology|JACC/],
	['aha', /American Heart Association/],
	['rsna', /RSNA|radiology\.rsna/],
	['elsevier', /Elsevier/],
	['springer', /Springer/],
	['wiley', /Wiley/],
	['oup-esc', /Oxford University Press|European Society of Cardiology/],
	['bmc', /BioMed Central|BMC /],
	['frontiers', /Frontiers/],
	['aapm', /Medical Physics|AAPM/],
	['thieme', /Thieme/]
];

const docs = readdirSync(join(cache, 'spans')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
const profile = docs.map(doc => {
	const spans = JSON.parse(readFileSync(join(cache, 'spans', `${doc}.json`), 'utf8'));
	const conf = JSON.parse(readFileSync(join(cache, 'confidence', `${doc}.json`), 'utf8'));
	const head = spans.pages.slice(0, 3).flatMap(p => p.items.map(i => i.text)).join(' ');
	const all = spans.pages.flatMap(p => p.items.map(i => i.text)).join(' ');
	const publisher = (PUBLISHERS.find(([, r]) => r.test(head)) ?? PUBLISHERS.find(([, r]) => r.test(all)) ?? ['other'])[0];
	const brackets = (all.match(/\[\d{1,3}(?:[,–-]\d{1,3})*\]/g) ?? []).length;
	const authorYear = (all.match(/\([A-Z][a-z]+(?: et al\.)?,? (?:19|20)\d\d[a-z]?\)/g) ?? []).length;
	const cjk = (all.match(/[一-鿿]/g) ?? []).length / Math.max(1, all.length);
	// Columns from the body runs of the middle pages: share of lines starting right of centre.
	const mid = spans.pages.slice(Math.floor(spans.pages.length / 4), Math.max(1, Math.ceil(spans.pages.length * 3 / 4))).slice(0, 12);
	let left = 0, right = 0, third = 0;
	for (const p of mid) {
		for (const i of p.items) {
			if (i.text.trim().length < 15) continue;
			const x = i.rect[0] / p.pageWidth;
			if (x > 0.62) third++;
			else if (x > 0.45) right++;
			else left++;
		}
	}
	const n = left + right + third || 1;
	const columns = third / n > 0.2 && right / n > 0.15 ? 3 : (right + third) / n > 0.25 ? 2 : 1;
	return {
		doc,
		pages: spans.pages.length,
		publisher,
		citation: brackets > 20 ? 'numeric-bracket' : authorYear > 10 ? 'author-year' : 'numeric-superscript',
		language: cjk > 0.05 ? 'zh' : 'en',
		columns,
		length: spans.pages.length > 40 ? 'long' : 'article',
		low: conf.filter(c => c.level === 'low').map(c => c.page),
		medium: conf.filter(c => c.level === 'medium').map(c => c.page),
		tablePages: conf.filter(c => c.boxes.some(b => b.type === 'table')).map(c => c.page),
		referencePages: conf.filter(c => c.boxes.length && c.boxes.filter(b => b.ref).length / c.boxes.length > 0.5).map(c => c.page)
	};
});

// Dev / validation split.
const dev = new Set(Object.keys(KNOWN).filter(d => docs.includes(d)));
const strata = new Map();
for (const p of profile) {
	if (dev.has(p.doc)) continue;
	const key = `${p.columns}|${p.length}`;
	strata.set(key, [...(strata.get(key) ?? []), p]);
}
const target = Math.round(docs.length * 0.4);
// Seeded order within each stratum; round-robin over strata so each gives the dev
// set about its share, and every stratum keeps at least one validation document.
const queues = [...strata.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, group]) =>
	[...group].sort((a, b) => hash(`${SEED}:${a.doc}`) - hash(`${SEED}:${b.doc}`))
);
while (dev.size < target && queues.some(q => q.length)) {
	for (const q of queues) {
		if (dev.size >= target) break;
		const take = q.length > 1 ? q.shift() : undefined;
		if (take) dev.add(take.doc);
	}
}

function pagesFor(p) {
	const random = rng(SEED ^ hash(p.doc));
	const picked = new Set(KNOWN[p.doc] ?? []);
	const add = page => page >= 1 && page <= p.pages && picked.size < PER_DOC && picked.add(page);
	add(1);
	add(p.tablePages[Math.floor(random() * p.tablePages.length)]);
	for (const page of [...p.low].sort(() => random() - 0.5).slice(0, 2)) add(page);
	add(p.medium[Math.floor(random() * p.medium.length)]);
	add(p.referencePages[0]);
	let guard = 0;
	while (picked.size < Math.min(PER_DOC, p.pages) && guard++ < 1000) add(1 + Math.floor(random() * p.pages));
	return [...picked].sort((a, b) => a - b);
}

const entry = p => ({
	doc: p.doc,
	tags: { columns: p.columns, length: p.length, publisher: p.publisher, citation: p.citation, language: p.language },
	pages: pagesFor(p)
});
const manifest = {
	version: 1,
	seed: SEED,
	perDoc: PER_DOC,
	note:
		'Document ids, layout tags and page numbers only. Dev pages are annotated and scored openly; validation pages are scored with --validation only (called the blind set until TRACE 6.0).',
	dev: profile.filter(p => dev.has(p.doc)).map(entry),
	validation: profile.filter(p => !dev.has(p.doc)).map(entry)
};
const count = list => list.reduce((n, e) => n + e.pages.length, 0);
const cover = (list, k) => Object.entries(list.reduce((m, e) => ({ ...m, [e.tags[k]]: (m[e.tags[k]] ?? 0) + 1 }), {})).map(([v, n]) => `${v}:${n}`).join(' ');
manifest.coverage = Object.fromEntries(
	['dev', 'validation'].map(
		s => [s, {
			documents: manifest[s].length,
			pages: count(manifest[s]),
			...Object.fromEntries(['columns', 'length', 'publisher', 'citation', 'language'].map(k => [k, cover(manifest[s], k)]))
		}]
	)
);
process.stdout.write(JSON.stringify(manifest, null, '\t').replace(/\[\s*([-\d.,\s]+?)\s*\]/g, (_, x) => `[${x.split(/,\s*/).join(', ')}]`) + '\n');
