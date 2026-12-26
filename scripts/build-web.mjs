/**
 * Build the web core bundle (TRACE 6.0, iOS M1c): build/web/duoleaf-core.js,
 * plus (M2a) the app's reader page: reader.html, reader.js, ios.css and the PDF.js worker,
 * an IIFE that sets globalThis.DuoLeafCore, for the iOS app's WKWebView.
 * The Zotero platform and the Zotero reader adapter are swapped for the stubs in
 * src/web/; any other Zotero-only module that gets in fails the build.
 * Run it after the plugin build: scripts/build.mjs clears build/.
 */
import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Modules that use Zotero / Gecko and must not be in the web bundle (platformBoundary60's list, less the two stubbed). */
export const ZOTERO_ONLY =
	/[\\/]src[\\/](?:platform[\\/]zotero|reader[\\/]zoteroReaderAdapter|reader[\\/]readerToolbar|lifecycle[\\/]|preferences[\\/]|notes[\\/]|index)\.ts$/;

const STUBS = { 'platform/zotero.ts': 'web/zoteroPlatform.stub.ts', 'reader/zoteroReaderAdapter.ts': 'web/readerAdapter.stub.ts' };

const stubPlugin = {
	name: 'duoleaf-web-stubs',
	setup(b) {
		b.onResolve({ filter: /(?:^|\/)(?:zotero|zoteroReaderAdapter)$/ }, async args => {
			if (args.pluginData === 'stub') return undefined;
			const r = await b.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, pluginData: 'stub' });
			const rel = r.path.slice(join(root, 'src').length + 1).replace(/\\/g, '/');
			return STUBS[rel] ? { path: join(root, 'src', STUBS[rel]) } : r;
		});
	}
};

/** Options shared by the build and the test. */
export function webBuildOptions(extra = {}) {
	return {
		entryPoints: [join(root, 'src', 'web', 'core.ts')],
		bundle: true,
		format: 'iife',
		globalName: 'DuoLeafCore',
		// WKWebView on iOS 16 and later.
		target: 'safari16',
		platform: 'browser',
		loader: { '.css': 'text', '.svg': 'text', '.ftl': 'text' },
		plugins: [stubPlugin],
		metafile: true,
		logLevel: 'error',
		banner: { js: '/* DuoLeaf web core — generated bundle; sources in src/ (AGPL-3.0) */' },
		...extra
	};
}

/** The Zotero-only modules a build's metafile shows got in (should be none). */
export function zoteroModules(metafile) {
	return Object.keys(metafile.inputs).filter(f => ZOTERO_ONLY.test(resolve(root, f)));
}

/** The bundle built in memory, for the tests: its code and the modules in it. */
export async function buildWebInMemory() {
	const r = await build(webBuildOptions({ write: false }));
	return { code: r.outputFiles[0].text, modules: Object.keys(r.metafile.inputs), zotero: zoteroModules(r.metafile) };
}

export async function buildWeb() {
	const outDir = join(root, 'build', 'web');
	const outfile = join(outDir, 'duoleaf-core.js');
	mkdirSync(outDir, { recursive: true });
	const r = await build(webBuildOptions({ outfile }));
	const bad = zoteroModules(r.metafile);
	if (bad.length) throw new Error(`Zotero-only modules in the web bundle: ${bad.join(', ')}`);
	// TRACE 6.0 (iOS M2a): the reader page of the app (PDF.js), its stylesheets and the PDF.js worker.
	const reader = await build(readerBuildOptions({ outfile: join(outDir, 'reader.js') }));
	const badReader = zoteroModules(reader.metafile);
	if (badReader.length) throw new Error(`Zotero-only modules in the reader bundle: ${badReader.join(', ')}`);
	copyFileSync(join(root, 'src', 'web', 'reader.html'), join(outDir, 'reader.html'));
	copyFileSync(join(root, 'src', 'web', 'ios.css'), join(outDir, 'ios.css'));
	// iOS polish: the plugin's model catalogue, for the app's settings.
	writeFileSync(join(outDir, 'models.json'), JSON.stringify(await modelCatalogue()));
	// DuoLeaf 0.2: the paper to try the app with, and its translations (no key needed).
	const { demoPdf, demoTexts } = await import('./ios/demo-paper.mjs');
	writeFileSync(join(outDir, 'demo.pdf'), await demoPdf());
	writeFileSync(join(outDir, 'demo.json'), JSON.stringify(demoTexts()));
	// M5b: the plugin's CJK font, for the translated PDF.
	mkdirSync(join(outDir, 'fonts'), { recursive: true });
	copyFileSync(join(root, 'assets', 'fonts', 'NotoSansSC-PM.ttf'), join(outDir, 'fonts', 'NotoSansSC-PM.ttf'));
	// M3b: the overlay's styles are the plugin's own.
	copyFileSync(join(root, 'src', 'ui', 'styles', 'translationPane.css'), join(outDir, 'translationPane.css'));
	copyFileSync(join(root, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'), join(outDir, 'pdf.worker.min.mjs'));
	for (const dir of ['cmaps', 'standard_fonts']) cpSync(join(root, 'node_modules', 'pdfjs-dist', dir), join(outDir, dir), { recursive: true });
	return { outfile, modules: Object.keys(r.metafile.inputs).length };
}

/** src/translation/providers/modelCatalog.ts as data: per service the default and the models, in the picker's order. */
export async function modelCatalogue() {
	const r = await build({
		stdin: {
			contents: `import { MODEL_CATALOG, MODEL_GROUP_ORDER, recommendedModelFor } from './src/translation/providers/modelCatalog';
				export default Object.fromEntries(Object.entries(MODEL_CATALOG).map(([id, e]) => [id, {
					checked: e.checked, default: recommendedModelFor(id),
					models: MODEL_GROUP_ORDER.flatMap(g => e.models.filter(m => m.group === g)).map(m => ({ id: m.id, group: m.group, ...(m.free ? { free: true } : {}) }))
				}]));`,
			resolveDir: root,
			loader: 'ts'
		},
		bundle: true,
		format: 'esm',
		platform: 'neutral',
		write: false
	});
	return (await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`)).default;
}

/** The app's reader page script (M2a): ESM for WKWebView, PDF.js bundled in. */
export function readerBuildOptions(extra = {}) {
	return {
		entryPoints: [join(root, 'src', 'web', 'reader.ts')],
		bundle: true,
		format: 'esm',
		target: 'safari16',
		platform: 'browser',
		loader: { '.css': 'text', '.svg': 'text', '.ftl': 'text' },
		plugins: [stubPlugin],
		metafile: true,
		logLevel: 'error',
		banner: { js: '/* DuoLeaf iOS reader — generated bundle; sources in src/web/ (AGPL-3.0); PDF.js (Apache-2.0) */' },
		...extra
	};
}

/** The reader bundle built in memory, for the tests. */
export async function buildReaderInMemory() {
	const r = await build(readerBuildOptions({ write: false, outfile: 'reader.js' }));
	return { code: r.outputFiles[0].text, modules: Object.keys(r.metafile.inputs), zotero: zoteroModules(r.metafile) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { outfile, modules } = await buildWeb();
	console.log(`web core: ${outfile} (${modules} modules)`);
}
