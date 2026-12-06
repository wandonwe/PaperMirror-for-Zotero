/**
 * TRACE P1.3 · local correction tool for gold pages (docs/eval/SPEC.md §6).
 *
 *   node scripts/eval/annotate.mjs --pdfs <dir> --cache <corpus output dir> --gold <dir>
 *        [--manifest docs/eval/sample-v1.json --set dev|validation] [--retest <dir> --share 0.1] [--port 4317]
 *
 * Opens http://127.0.0.1:4317 . The page renders each PDF page with the repo's
 * own pdf.js, draws the extracted runs coloured by gold block, and saves the
 * corrected page to <gold>/<doc>-p<page>.gold.json. A page without a gold file
 * starts from the pipeline's pre-label. Time spent per page is appended to
 * <gold>/annotation-log.jsonl (document, page, seconds — no text).
 *
 * --review figure-labels: serves only the saved pages where a run left out as
 * figure-text or stray reads as a word label (SPEC §3 rule 7: labels inside a
 * figure are content, type figure-label), so they can be checked against the
 * rule without opening every page.
 *
 * --retest: test–retest. Serves a seeded random share of the pages already
 * corrected in --gold, starting again from the pre-label, and saves to the
 * --retest directory; compare with `eval.mjs --gold <gold> --agree <retest>`.
 * `--count N` takes exactly N pages instead of a share.
 *
 * --blank (TRACE 6.0, A3): a page without a saved file starts empty, every run
 * unassigned, instead of from the pipeline's pre-label, so the pipeline cannot
 * anchor the annotation. Used with --retest to measure how much the first
 * annotation leaned on the pre-label (`--agree` reports it).
 *
 * Listens on 127.0.0.1 only. The run text is sent to the local page for
 * display and never written anywhere.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEdges, readSpans, structureDocument, type Extracted } from '../corpus/docPipeline';
import { validateGold, type GoldPage } from '../../src/eval/gold';
import { blankPage, prelabelPage } from '../../src/eval/prelabel';
import { retestSample } from '../../src/eval/retest';
import { isLabelText } from '../../src/reader/refine/figureLabels';
import { continuityLinks } from '../../src/translation/sourceContinuity';
import type { PageStructure } from '../../src/reader/pagePipeline';

function arg(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}
const pdfDir = arg('pdfs'), cache = arg('cache'), goldDir = arg('gold');
if (!pdfDir || !cache || !goldDir) {
	console.error('usage: see the header of scripts/eval/annotate.ts');
	process.exit(2);
}
const retestDir = arg('retest');
const outDir = retestDir ?? goldDir;
const port = Number(arg('port') ?? 4317);
const blank = process.argv.includes('--blank');
mkdirSync(outDir, { recursive: true });

// The bundle runs from scripts/eval/.build; the page and pdf.js are resolved from the repo.
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const html = join(repo, 'scripts', 'eval', 'annotate.html');
const pdfjs = join(repo, 'node_modules', 'pdfjs-dist', 'build');

interface Item {
	doc: string;
	page: number;
}


function queue(): Item[] {
	if (retestDir) {
		const share = Number(arg('share') ?? 0.1);
		const done = readdirSync(goldDir!).filter(f => f.endsWith('.gold.json')).map(f => JSON.parse(readFileSync(join(goldDir!, f), 'utf8')) as GoldPage)
			.filter(g => g.status !== 'prelabel').map(g => ({ doc: g.doc, page: g.page }));
		const n = arg('count') !== undefined ? Math.min(done.length, Math.max(1, Number(arg('count')))) : Math.max(1, Math.round(done.length * share));
		return retestSample(done, n);
	}
	const manifest = arg('manifest');
	if (manifest) {
		const m = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, { doc: string; pages: number[] }[]>;
		// 'blind' was the validation set's name until 6.0.
		const set = arg('set') === 'blind' ? 'validation' : arg('set') ?? 'dev';
		return (m[set] ?? []).flatMap(e => e.pages.map(page => ({ doc: e.doc, page })));
	}
	return readdirSync(goldDir!).filter(f => f.endsWith('.gold.json')).map(f => {
		const m = /^(.+)-p(\d+)\.gold\.json$/.exec(f)!;
		return { doc: m[1]!, page: Number(m[2]) };
	});
}

/**
 * TRACE 6.0: the pages to re-check under SPEC §3 rule 7 — a run set aside as
 * figure-text or stray that reads as a word label (the figure-label refiner's
 * own test, isLabelText).
 */
async function needsLabelReview(i: Item): Promise<boolean> {
	const f = file(outDir, i.doc, i.page);
	if (!existsSync(f)) return false;
	const gold = JSON.parse(readFileSync(f, 'utf8')) as GoldPage;
	const runs = (await loadDoc(i.doc)).extracted[i.page - 1];
	if (!runs) return false;
	return gold.ignore.some(x => (x.reason === 'figure-text' || x.reason === 'stray') && x.spans.some(sid => isLabelText(runs[sid]?.text ?? '')));
}

const review = arg('review');
if (review !== undefined && review !== 'figure-labels') {
	console.error('--review takes: figure-labels');
	process.exit(2);
}
let reviewQueue: Promise<Item[]> | undefined;
async function servedQueue(): Promise<Item[]> {
	if (review !== 'figure-labels') return queue();
	reviewQueue ??= (async () => {
		const all = queue(), keep: Item[] = [];
		for (const i of all) if (await needsLabelReview(i)) keep.push(i);
		console.log(`--review figure-labels: ${keep.length} of ${all.length} pages to check`);
		return keep;
	})();
	return reviewQueue;
}

const docs = new Map<string, Promise<{ extracted: Extracted[]; results: PageStructure[]; links: [string, string][]; sizes: { w: number; h: number }[] }>>();
function loadDoc(doc: string) {
	if (!docs.has(doc)) {
		docs.set(
			doc,
			(async () => {
				mkdirSync(join(cache!, 'spans'), { recursive: true });
				mkdirSync(join(cache!, 'edges'), { recursive: true });
				const pdf = join(pdfDir!, `${doc}.pdf`);
				const spans = await readSpans(pdf, join(cache!, 'spans'));
				spans.edges = await readEdges(pdf, join(cache!, 'edges'));
				const extracted: Extracted[] = [], results: PageStructure[] = [];
				structureDocument(spans, (e, i, r) => {
					extracted[i] = e;
					results[i] = r;
				});
				return { extracted, results, links: continuityLinks(results.map(r => r.blocks)), sizes: spans.pages.map(p => ({ w: p.pageWidth, h: p.pageHeight })) };
			})()
		);
	}
	return docs.get(doc)!;
}

const file = (dir: string, doc: string, page: number) => join(dir, `${doc}-p${page}.gold.json`);
const compact = (g: GoldPage) => JSON.stringify(g, null, '\t').replace(/\[\s*([-\d.,\s]+?)\s*\]/g, (_, x: string) => `[${x.split(/,\s*/).join(', ')}]`) + '\n';

async function pageData(doc: string, page: number) {
	const d = await loadDoc(doc);
	const runs = d.extracted[page - 1], result = d.results[page - 1];
	if (!runs || !result) throw new Error(`${doc}: no page ${page}`);
	const saved = file(outDir, doc, page);
	let gold: GoldPage;
	if (existsSync(saved)) gold = JSON.parse(readFileSync(saved, 'utf8')) as GoldPage;
	else if (blank) gold = blankPage(doc, page, runs);
	else {
		// Pre-label this page alone: a link to an earlier page is only offered when that page is labelled too.
		const earlier = new Map<string, { page: number; id: string }>();
		const prev = file(outDir, doc, page - 1);
		if (page > 1 && existsSync(prev)) {
			// Map the previous page's predicted blocks to the gold blocks saved for it, by shared runs.
			const saved = JSON.parse(readFileSync(prev, 'utf8')) as GoldPage;
			for (const b of d.results[page - 2]!.blocks) {
				// The block's END: the last saved gold block (in reading order) holding one of its runs.
				const ids = new Set(b.sourceSpanIds ?? []);
				const last = [...saved.blocks].reverse().find(g => g.spans.some(s => ids.has(s)));
				if (last) earlier.set(b.id, { page: page - 1, id: last.id });
			}
		}
		gold = prelabelPage(doc, page, runs, result.blocks, result.drops, d.links, earlier);
	}
	return {
		doc,
		page,
		size: d.sizes[page - 1],
		runs: runs.map((r, sid) => ({ sid, rect: r.rect, text: r.text })),
		gold,
		saved: existsSync(saved),
		errors: validateGold(gold, runs)
	};
}

function send(res: ServerResponse, status: number, body: string | Buffer, type = 'application/json; charset=utf-8'): void {
	res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
	res.end(body);
}

async function body(req: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const c of req) chunks.push(c as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
	try {
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
		const doc = url.searchParams.get('doc') ?? '', page = Number(url.searchParams.get('page'));
		if (doc && !/^[\w.-]+$/.test(doc)) return send(res, 400, '{"error":"bad doc"}');
		if (url.pathname === '/') return send(res, 200, readFileSync(html), 'text/html; charset=utf-8');
		if (url.pathname === '/pdfjs/pdf.mjs' || url.pathname === '/pdfjs/pdf.worker.mjs') {
			return send(res, 200, readFileSync(join(pdfjs, url.pathname.slice(7))), 'text/javascript');
		}
		if (url.pathname === '/api/queue') {
			const items = (await servedQueue()).map(i => {
				const f = file(outDir, i.doc, i.page);
				return { ...i, status: existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as GoldPage).status : 'new' };
			});
			return send(res, 200, JSON.stringify({ items, retest: !!retestDir, blank }));
		}
		if (url.pathname === '/pdf') return send(res, 200, readFileSync(join(pdfDir!, `${doc}.pdf`)), 'application/pdf');
		if (url.pathname === '/api/page' && req.method === 'GET') return send(res, 200, JSON.stringify(await pageData(doc, page)));
		if (url.pathname === '/api/page' && req.method === 'PUT') {
			const { gold, seconds } = JSON.parse(await body(req)) as { gold: GoldPage; seconds?: number };
			const d = await loadDoc(doc);
			const runs = d.extracted[page - 1];
			if (!runs || gold.doc !== doc || gold.page !== page) return send(res, 400, '{"error":"page mismatch"}');
			gold.annotatedAt = new Date().toISOString();
			writeFileSync(file(outDir, doc, page), compact(gold));
			if (seconds && seconds > 0) {
				appendFileSync(join(outDir, 'annotation-log.jsonl'), JSON.stringify({ doc, page, seconds: Math.round(seconds), status: gold.status, at: gold.annotatedAt }) + '\n');
			}
			return send(res, 200, JSON.stringify({ errors: validateGold(gold, runs) }));
		}
		send(res, 404, '{"error":"not found"}');
	}
	catch (e) {
		send(res, 500, JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
	}
});
server.listen(port, '127.0.0.1', () => console.log(`annotation tool: http://127.0.0.1:${port}  (saving to ${outDir}${blank ? '; new pages start blank' : ''})`));
