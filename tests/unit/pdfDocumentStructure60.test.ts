/**
 * TRACE 6.0 (iOS M2b): one PDF read with PDF.js and structured with the
 * plugin's pipeline (src/reader/pdfDocumentStructure.ts), shared by the corpus
 * tools and the iOS reader. The corpus diff checks the move (45 papers, fresh
 * reads: identical runs, lines and images, 0 of 1,733 pages changed); this
 * checks the module on its own, on a synthetic paper written by
 * scripts/ios/sample-pdf.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readDocumentEdges, readDocumentImages, readDocumentSpans, structureDocumentSpans, type PdfjsDocument } from '../../src/reader/pdfDocumentStructure';

// Loaded at run time, not bundled into the test (PDF.js finds its worker next to itself).
const PDFJS = 'pdfjs-dist/legacy/build/pdf.mjs';
type Pdfjs = { getDocument(o: unknown): { promise: Promise<unknown> }; OPS: Record<string, number> };
const pdfjs = () => import(PDFJS) as Promise<Pdfjs>;

async function samplePaper(): Promise<PdfjsDocument> {
	const file = join(mkdtempSync(join(tmpdir(), 'pm-sample-')), 'sample.pdf');
	execFileSync(process.execPath, [resolve('scripts/ios/sample-pdf.mjs'), file]);
	const { getDocument } = await pdfjs();
	const dist = resolve('node_modules/pdfjs-dist');
	return (await getDocument({
		data: new Uint8Array(readFileSync(file)),
		isEvalSupported: false,
		cMapUrl: join(dist, 'cmaps') + '/',
		cMapPacked: true,
		standardFontDataUrl: join(dist, 'standard_fonts') + '/',
		verbosity: 0
	}).promise) as unknown as PdfjsDocument;
}

test('a PDF read with PDF.js and structured with the plugin pipeline, without Zotero', async () => {
	const pdf = await samplePaper();
	const { OPS } = await pdfjs();
	const spans = await readDocumentSpans('sample', pdf);
	assert.equal(spans.pages.length, 3);
	assert.deepEqual([spans.pages[0]!.pageWidth, spans.pages[0]!.pageHeight], [612, 792]);
	assert.ok(spans.pages[0]!.items.some(i => i.bold && /Keeping the Page/.test(i.text)), 'bold runs from the embedded font name');
	spans.edges = await readDocumentEdges(pdf, OPS);
	spans.images = await readDocumentImages(pdf, OPS);
	assert.ok(spans.edges[1]!.length >= 3, 'the ruled table on page 2');
	const types: string[][] = [];
	structureDocumentSpans(spans, (_runs, pageIndex, result) => {
		types[pageIndex] = result.blocks.map(b => b.type);
	});
	assert.equal(types.length, 3);
	assert.equal(types[0]![0], 'title');
	assert.ok(types[0]!.includes('heading') && types[0]!.includes('paragraph'));
	assert.ok(types[1]!.includes('table'), 'the ruled table is a table');
	assert.ok(types[2]!.includes('heading') && types[2]!.includes('list'), 'a heading, and the references as a list');
});

test('the corpus tools and the iOS reader both use it', () => {
	const pipeline = readFileSync(resolve('scripts/corpus/docPipeline.ts'), 'utf8');
	assert.match(pipeline, /from '..\/..\/src\/reader\/pdfDocumentStructure'/);
	assert.ok(!/getTextContent\(\)/.test(pipeline), 'no second copy of the reading in the corpus tools');
	const reader = readFileSync(resolve('src/web/reader.ts'), 'utf8');
	assert.match(reader, /from '..\/reader\/pdfDocumentStructure'/);
	assert.match(reader, /structureDocumentSpans\(/);
});
