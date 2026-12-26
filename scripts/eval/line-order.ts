/**
 * TRACE 6.0 · paragraphs whose lines are out of order: a line that stands above the one read before it, in
 * the same column. The source, and with it the translation, is then garbled.
 *
 *   node scripts/eval/line-order.mjs --pdfs <dir> --cache <dir> --docs a,b,… [--list]
 *
 * Totals only, unless --list (never for the validation set). --dump <file> writes every block's text for a diff.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEdges, readImages, readSpans, structureDocument } from '../corpus/docPipeline';
import type { PageStructure } from '../../src/reader/pagePipeline';
import { builtinRefiners, DEFAULT_REFINERS } from '../../src/reader/refine/builtin';

const arg = (n: string): string | undefined => process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined;
const cache = arg('cache')!, { refiners, mode } = builtinRefiners(DEFAULT_REFINERS), list = process.argv.includes('--list');
for (const d of ['spans', 'edges', 'images']) mkdirSync(join(cache, d), { recursive: true });
let blocks = 0, wrong = 0;
const dump: Record<string, unknown> = {};
for (const doc of arg('docs')!.split(',')) {
	const pdf = join(arg('pdfs')!, `${doc}.pdf`), spans = await readSpans(pdf, join(cache, 'spans'));
	spans.edges = await readEdges(pdf, join(cache, 'edges'));
	spans.images = await readImages(pdf, join(cache, 'images'));
	const pages: PageStructure[] = [];
	structureDocument(spans, (_e, i, r) => pages[i] = r, { refine: mode, refiners });
	pages.forEach((p, i) => {
		dump[`${doc}:${i + 1}`] = p.blocks.map(b => [b.id, b.type, b.sourceText, b.lineRectsPdf]);
		for (const b of p.blocks) {
			if (b.tableRow !== undefined || b.textTurn || !['paragraph', 'list', 'heading', 'title', 'caption', 'footnote'].includes(b.type)) continue;
			blocks++;
			const r = b.lineRectsPdf ?? [];
			const back = r.findIndex((c, k) => {
				const a = r[k - 1];
				return !!a && c[3] > a[3] + (a[3] - a[1]) * .6 && Math.min(a[2], c[2]) - Math.max(a[0], c[0]) > 0;
			});
			if (back < 0) continue;
			wrong++;
			if (list) console.log(`${doc} p${i + 1} ${b.id} ${b.type} line ${back} of ${r.length}: ${r.slice(Math.max(0, back - 3), back + 3).map(x => x.map(v => v.toFixed(0)).join(',')).join(' | ')}\n   ${b.sourceText.slice(0, 260)}`);
		}
	});
}
console.log(`${wrong} of ${blocks} blocks have a line above the one read before it`);
if (arg('dump')) writeFileSync(arg('dump')!, JSON.stringify(dump));
