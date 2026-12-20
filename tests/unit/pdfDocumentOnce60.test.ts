/**
 * TRACE 6.0 (iOS M5a): reading a document in one pass gives the same runs,
 * segments and image rectangles — and so the same blocks — as the three
 * passes the corpus tools use. The sample PDF always; real papers too when
 * PM_CORPUS_PDFS names a folder of them (they are not in the repository).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
	readDocumentEdges,
	readDocumentImages,
	readDocumentOnce,
	readDocumentSpans,
	structureDocumentSpans,
	type PdfjsDocument
} from '../../src/reader/pdfDocumentStructure';

const PDFJS = 'pdfjs-dist/legacy/build/pdf.mjs';
type Pdfjs = { getDocument(o: unknown): { promise: Promise<unknown> }; OPS: Record<string, number> };

async function open(file: string): Promise<{ pdf: PdfjsDocument; OPS: Record<string, number> }> {
	const { getDocument, OPS } = (await import(PDFJS)) as Pdfjs;
	const dist = resolve('node_modules/pdfjs-dist');
	const pdf =
		(await getDocument({
			data: new Uint8Array(readFileSync(file)),
			isEvalSupported: false,
			cMapUrl: join(dist, 'cmaps') + '/',
			cMapPacked: true,
			standardFontDataUrl: join(dist, 'standard_fonts') + '/',
			verbosity: 0
		}).promise) as PdfjsDocument;
	return { pdf, OPS };
}

/** Both readers on fresh copies of the file; the inputs and the blocks must match. */
async function compare(file: string): Promise<number> {
	const a = await open(file);
	const three = await readDocumentSpans('d', a.pdf);
	three.edges = await readDocumentEdges(a.pdf, a.OPS);
	three.images = await readDocumentImages(a.pdf, a.OPS);
	const b = await open(file);
	const seen: number[] = [];
	const once = await readDocumentOnce('d', b.pdf, b.OPS, i => seen.push(i));
	assert.deepEqual(seen, [...Array(a.pdf.numPages).keys()], `${file}: progress`);
	assert.deepEqual(once.pages, three.pages, `${file}: runs`);
	assert.deepEqual(once.edges, three.edges, `${file}: segments`);
	assert.deepEqual(once.images, three.images, `${file}: images`);
	const blocks = (spans: typeof three) => {
		const out: string[] = [];
		structureDocumentSpans(spans, (_r, i, result) => (out[i] = JSON.stringify(result.blocks)));
		return out;
	};
	assert.deepEqual(blocks(once), blocks(three), `${file}: blocks`);
	return a.pdf.numPages;
}

test('one pass reads the sample PDF exactly as three passes do (M5a)', async () => {
	const file = join(mkdtempSync(join(tmpdir(), 'pm-once-')), 'sample.pdf');
	execFileSync(process.execPath, [resolve('scripts/ios/sample-pdf.mjs'), file]);
	assert.equal(await compare(file), 3);
});

const corpus = process.env.PM_CORPUS_PDFS;
test('one pass reads real papers exactly as three passes do (PM_CORPUS_PDFS)', { skip: !corpus || !existsSync(corpus) }, async () => {
	let pages = 0;
	const files = readdirSync(corpus!).filter(f => f.endsWith('.pdf')).sort();
	for (const f of files) pages += await compare(join(corpus!, f));
	console.log(`# corpus: ${files.length} PDFs, ${pages} pages identical`);
});
