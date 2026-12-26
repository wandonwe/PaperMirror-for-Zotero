/**
 * TRACE 6.0 · how often a page read in the pipeline's block order would read
 * wrongly (for the iOS reading view, which sets the text in one column).
 *
 *   node scripts/eval/article-order.mjs --gold <dir> --pdfs <dir> --cache <dir> [--list]
 *
 * Per page, the running text (title, headings, paragraphs, lists): steps from one
 * block to the next that go back in the gold order, and running text the pipeline
 * does not give as such. The gold blocks of many pages were not put in reading
 * order (SPEC asks for none): a step back is a page to look at, not an error.
 * `--boxes <file>` writes the order for drawing over the pages.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEdges, readImages, readSpans, structureDocument, type Extracted } from '../corpus/docPipeline';
import type { GoldPage } from '../../src/eval/gold';
import type { PageStructure } from '../../src/reader/pagePipeline';
import { builtinRefiners, DEFAULT_REFINERS } from '../../src/reader/refine/builtin';
import { isBrokenUp, runningHeads, runningText, startBox } from '../../src/web/articleOrder';

const arg = (n: string): string => process.argv[process.argv.indexOf(`--${n}`) + 1]!;
const BODY = new Set(['title', 'heading', 'paragraph', 'list']);

const gold = readdirSync(arg('gold')).filter(f => f.endsWith('.gold.json')).sort().map(f => JSON.parse(readFileSync(join(arg('gold'), f), 'utf8')) as GoldPage);
const docs = new Map<string, GoldPage[]>();
for (const g of gold) docs.set(g.doc, [...(docs.get(g.doc) ?? []), g]);
const cache = arg('cache'), { refiners, mode } = builtinRefiners(DEFAULT_REFINERS);
for (const d of ['spans', 'edges', 'images']) mkdirSync(join(cache, d), { recursive: true });
let pages = 0, wrongPages = 0, steps = 0, back = 0, chars = 0, missing = 0, foreign = 0, shown = 0;
const bad: string[] = [], broken: string[] = [];
for (const [doc, list] of docs) {
	const pdf = join(arg('pdfs'), `${doc}.pdf`);
	const spans = await readSpans(pdf, join(cache, 'spans'));
	spans.edges = await readEdges(pdf, join(cache, 'edges'));
	spans.images = await readImages(pdf, join(cache, 'images'));
	const extracted: Extracted[] = [], results: PageStructure[] = [];
	structureDocument(spans, (e, i, r) => {
		extracted[i] = e;
		results[i] = r;
	}, { refine: mode, refiners });
	const heads = runningHeads(results.map(r => r.blocks), spans.pages.map(p => p.height));
	for (const g of list) {
		const runs = extracted[g.page - 1]!, size = (s: number) => runs[s]?.text.replace(/\s/g, '').length ?? 0;
		const owner = new Map<number, number>();
		g.blocks.forEach((b, i) => b.spans.forEach(s => owner.set(s, i)));
		const text = runningText(results[g.page - 1]!.blocks, spans.images[g.page - 1], heads[g.page - 1]), read = new Set<number>();
		// Where each block stands in the gold order: by the gold block most of its characters belong to.
		const at: number[] = [];
		let wrong = 0;
		for (const b of text) {
			const share = new Map<number, number>();
			for (const s of b.sourceSpanIds ?? []) {
				read.add(s);
				const o = owner.get(s);
				share.set(o ?? -1, (share.get(o ?? -1) ?? 0) + size(s));
				shown += size(s);
				if (o === undefined || !(BODY.has(g.blocks[o]!.type) || g.blocks[o]!.type === 'reference')) foreign += size(s);
			}
			const best = [...share].sort((a, c) => c[1] - a[1])[0];
			if (best && best[0] >= 0 && BODY.has(g.blocks[best[0]]!.type)) at.push(best[0]);
		}
		for (let i = 1; i < at.length; i++) {
			steps++;
			if (at[i]! < at[i - 1]!) wrong++;
		}
		back += wrong;
		pages++;
		if (isBrokenUp(text)) broken.push(`${doc} p${g.page}`);
		let lost = 0;
		g.blocks.forEach(b => {
			if (!BODY.has(b.type)) return;
			for (const s of b.spans) {
				chars += size(s);
				if (!read.has(s)) lost += size(s);
			}
		});
		missing += lost;
		if (wrong) wrongPages++;
		if (wrong || lost > 40) bad.push(`${doc} p${g.page}: ${wrong} back, ${lost} characters not in the running text`);
	}
}
console.log(`${pages} pages; ${wrongPages} with a step back (${(100 * wrongPages / pages).toFixed(1)}%); ${back} of ${steps} steps`);
console.log(`running text not given as such ${(100 * missing / chars).toFixed(2)}% of characters; other matter among it ${(100 * foreign / shown).toFixed(2)}%`);
console.log(`${broken.length} pages shown as printed (paragraphs not put together)${process.argv.includes('--list') ? `: ${broken.join(', ')}` : ''}`);
if (process.argv.includes('--list')) for (const b of bad) console.log('  ' + b);
if (process.argv.includes('--show')) {
	for (const spec of arg('show').split(',')) {
		const [doc, p] = spec.split(':') as [string, string], g = docs.get(doc)!.find(x => x.page === Number(p))!;
		const spans = await readSpans(join(arg('pdfs'), `${doc}.pdf`), join(cache, 'spans'));
		spans.edges = await readEdges(join(arg('pdfs'), `${doc}.pdf`), join(cache, 'edges'));
		spans.images = await readImages(join(arg('pdfs'), `${doc}.pdf`), join(cache, 'images'));
		structureDocument(spans, (_e, i, r) => {
			if (i !== Number(p) - 1) return;
			console.log(spec);
			for (const b of runningText(r.blocks)) {
				const n = new Map<number, number>();
				for (const s of b.sourceSpanIds ?? []) { const o = g.blocks.findIndex(x => x.spans.includes(s)); n.set(o, (n.get(o) ?? 0) + 1); }
				const o = [...n].sort((a, c) => c[1] - a[1])[0]?.[0] ?? -1, x = b.boundingBox;
				console.log('  ', b.order, 'gold', o, g.blocks[o]?.type ?? '-', b.type, 'col', b.column, x ? [x.x, x.y, x.width, x.height].map(Math.round).join(' ') : '', b.isReference ? 'ref' : '', b.sourceText.length);
			}
		}, { refine: mode, refiners });
	}
}
if (process.argv.includes('--boxes')) {
	// Every gold page's order, for drawing over the page (out of the repository).
	const out: Record<string, number[][]> = {};
	for (const [doc, list] of docs) {
		const pdf = join(arg('pdfs'), `${doc}.pdf`), spans = await readSpans(pdf, join(cache, 'spans'));
		spans.edges = await readEdges(pdf, join(cache, 'edges'));
		spans.images = await readImages(pdf, join(cache, 'images'));
		const all: PageStructure[] = [];
		structureDocument(spans, (_e, i, r) => {
			all[i] = r;
		}, { refine: mode, refiners });
		const heads = runningHeads(all.map(r => r.blocks), spans.pages.map(p => p.height));
		for (const g of list) {
			out[`${doc}:${g.page}`] = runningText(all[g.page - 1]!.blocks, spans.images[g.page - 1], heads[g.page - 1]).map(b => {
				const x = startBox(b)!;
				return [x.left, x.right, x.top, x.bottom];
			});
		}
	}
	writeFileSync(arg('boxes'), JSON.stringify(out));
}
