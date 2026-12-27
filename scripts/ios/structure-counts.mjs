// TRACE 6.0 (iOS M2b): blocks per page and per type for one PDF, from the
// shared structure pipeline (src/reader/pdfDocumentStructure.ts) in Node, with
// the iOS reader's PDF.js options and the plugin's default refiners (M5a). CI compares this with what the app reports
// from WebKit for the same file.   node scripts/ios/structure-counts.mjs paper.pdf
import { build } from 'esbuild';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'pm-counts-'));
const entry = join(dir, 'entry.ts'), out = join(dir, 'entry.mjs');
writeFileSync(
	entry,
	`export * from ${JSON.stringify(join(root, 'src/reader/pdfDocumentStructure.ts'))};\nexport * from ${
		JSON.stringify(join(root, 'src/reader/refine/builtin.ts'))
	};`
);
await build({
	entryPoints: [entry],
	outfile: out,
	bundle: true,
	format: 'esm',
	platform: 'node',
	loader: { '.css': 'text', '.svg': 'text', '.ftl': 'text' },
	logLevel: 'error'
});
const m = await import(pathToFileURL(out).href);
const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
const pdfjs = join(root, 'node_modules', 'pdfjs-dist');
const pdf = await getDocument({
	data: new Uint8Array(readFileSync(process.argv[2])),
	isEvalSupported: false,
	cMapUrl: join(pdfjs, 'cmaps') + '/',
	cMapPacked: true,
	standardFontDataUrl: join(pdfjs, 'standard_fonts') + '/',
	verbosity: 0
}).promise;
const spans = await m.readDocumentSpans('doc', pdf);
spans.edges = await m.readDocumentEdges(pdf, OPS);
spans.images = await m.readDocumentImages(pdf, OPS);
const blocks = [], types = {};
// M5a: with the refiners the plugin runs by default, as the app now does.
const { refiners, mode } = m.builtinRefiners([...m.DEFAULT_REFINERS]);
m.structureDocumentSpans(spans, (_runs, pageIndex, result) => {
	blocks[pageIndex] = result.blocks.length;
	for (const b of result.blocks) types[b.type] = (types[b.type] ?? 0) + 1;
}, { refine: mode, refiners, includeReferences: false }); // 0.2: as the app does by default
console.log(JSON.stringify({ pages: pdf.numPages, blocks, types }));
