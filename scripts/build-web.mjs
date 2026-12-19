/**
 * Build the web core bundle (TRACE 6.0, iOS M1c): build/web/papermirror-core.js,
 * an IIFE that sets globalThis.PaperMirrorCore, for the iOS app's WKWebView.
 * The Zotero platform and the Zotero reader adapter are swapped for the stubs in
 * src/web/; any other Zotero-only module that gets in fails the build.
 * Run it after the plugin build: scripts/build.mjs clears build/.
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Modules that use Zotero / Gecko and must not be in the web bundle (platformBoundary60's list, less the two stubbed). */
export const ZOTERO_ONLY =
	/[\\/]src[\\/](?:platform[\\/]zotero|reader[\\/]zoteroReaderAdapter|reader[\\/]readerToolbar|lifecycle[\\/]|preferences[\\/]|notes[\\/]|index)\.ts$/;

const STUBS = { 'platform/zotero.ts': 'web/zoteroPlatform.stub.ts', 'reader/zoteroReaderAdapter.ts': 'web/readerAdapter.stub.ts' };

const stubPlugin = {
	name: 'papermirror-web-stubs',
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
		globalName: 'PaperMirrorCore',
		// WKWebView on iOS 16 and later.
		target: 'safari16',
		platform: 'browser',
		loader: { '.css': 'text', '.svg': 'text', '.ftl': 'text' },
		plugins: [stubPlugin],
		metafile: true,
		logLevel: 'error',
		banner: { js: '/* PaperMirror web core — generated bundle; sources in src/ (AGPL-3.0) */' },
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
	const outfile = join(root, 'build', 'web', 'papermirror-core.js');
	mkdirSync(dirname(outfile), { recursive: true });
	const r = await build(webBuildOptions({ outfile }));
	const bad = zoteroModules(r.metafile);
	if (bad.length) throw new Error(`Zotero-only modules in the web bundle: ${bad.join(', ')}`);
	return { outfile, modules: Object.keys(r.metafile.inputs).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { outfile, modules } = await buildWeb();
	console.log(`web core: ${outfile} (${modules} modules)`);
}
