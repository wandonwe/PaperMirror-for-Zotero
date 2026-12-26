/**
 * TRACE 6.0 · the iOS reading view, for a folder of PDFs: per page what is set
 * as text, what is shown as a picture, and what would be missing. Numbers only.
 *
 *   node scripts/eval/article.mjs --pdfs <dir> --cache <dir> --docs a,b,… [--list] [--boxes <file>]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEdges, readImages, readSpans, structureDocument, type Extracted } from '../corpus/docPipeline';
import type { PageStructure } from '../../src/reader/pagePipeline';
import { builtinRefiners, DEFAULT_REFINERS } from '../../src/reader/refine/builtin';
import { continuityLinks } from '../../src/translation/sourceContinuity';
import { articleAudit, articleOf, type PageSource, type PdfBox } from '../../src/web/article';
import { startBox } from '../../src/web/articleOrder';

const arg = (n: string): string | undefined => process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined;
const cache = arg('cache')!, { refiners, mode } = builtinRefiners(DEFAULT_REFINERS), drawn: Record<string, unknown[]> = {};
for (const d of ['spans', 'edges', 'images']) mkdirSync(join(cache, d), { recursive: true });
const all = { pages: 0, whole: 0, text: 0, pictures: 0, lost: 0, aside: 0 };
for (const doc of arg('docs')!.split(',')) {
	const pdf = join(arg('pdfs')!, `${doc}.pdf`), spans = await readSpans(pdf, join(cache, 'spans'));
	spans.edges = await readEdges(pdf, join(cache, 'edges'));
	spans.images = await readImages(pdf, join(cache, 'images'));
	const runs: Extracted[] = [], pages: PageStructure[] = [];
	structureDocument(spans, (e, i, r) => {
		runs[i] = e;
		pages[i] = r;
	}, { refine: mode, refiners });
	const sources = pages.map((p, i): PageSource => ({
		blocks: p.blocks,
		drops: p.drops,
		runs: runs[i]!,
		images: (spans.images![i] ?? []) as PdfBox[],
		edges: (spans.edges![i] ?? []) as PdfBox[],
		width: spans.pages[i]!.pageWidth,
		height: spans.pages[i]!.pageHeight,
		origin: spans.pages[i]!.origin
	}));
	const article = articleOf(sources, continuityLinks(pages.map(p => p.blocks))), of = { whole: 0, text: 0, pictures: 0, lost: 0, aside: 0 }, missing: string[] = [];
	article.forEach((a, i) => {
		const n = articleAudit(sources[i]!, a);
		for (const k of ['text', 'pictures', 'lost', 'aside'] as const) of[k] += n[k];
		if (a.whole) of.whole++;
		if (n.lost > 20) missing.push(`p${i + 1}:${n.lost}`);
		const byId = new Map(sources[i]!.blocks.map(b => [b.id, b]));
		drawn[`${doc}:${i + 1}`] = a.items.map(x => {
			if (x.kind === 'picture') return ['P', ...x.box];
			const b = startBox(byId.get(x.id)!)!;
			return [x.joins !== undefined ? 'J' : x.type === 'caption' ? 'C' : 'T', b.left, -b.bottom, b.right, -b.top];
		});
	});
	all.pages += article.length;
	for (const k of ['whole', 'text', 'pictures', 'lost', 'aside'] as const) all[k] += of[k];
	const sum = of.text + of.pictures + of.lost;
	if (process.argv.includes('--list')) console.log(`${doc}: ${article.length} pages, ${of.whole} as printed; text ${(100 * of.text / sum).toFixed(1)}%, pictures ${(100 * of.pictures / sum).toFixed(1)}%, missing ${of.lost}${missing.length ? ` (${missing.slice(0, 8).join(' ')})` : ''}`);
}
const sum = all.text + all.pictures + all.lost;
console.log(`${all.pages} pages, ${all.whole} as printed; text ${(100 * all.text / sum).toFixed(1)}%, pictures ${(100 * all.pictures / sum).toFixed(1)}%, missing ${all.lost} characters (${(100 * all.lost / sum).toFixed(3)}%); set aside ${all.aside}`);
if (arg('boxes')) writeFileSync(arg('boxes')!, JSON.stringify(drawn));
