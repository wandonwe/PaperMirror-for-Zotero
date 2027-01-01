/**
 * Test runner: bundle each tests/unit/*.test.ts with esbuild, then execute
 * with the Node built-in test runner.
 *   node scripts/test.mjs            this repository's tests
 *   node scripts/test.mjs --papers   tests over the original pages of papers, in a private folder
 *                                    ($TRACE_PDF_PAPERS/plugin): their texts may not be published
 */

import { build } from 'esbuild';
import { existsSync, readdirSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const papers = process.argv.includes('--papers');
if (papers && !process.env.TRACE_PDF_PAPERS) throw new Error('Set TRACE_PDF_PAPERS to the folder with the paper tests.');
const base = papers ? resolve(process.env.TRACE_PDF_PAPERS, 'plugin') : root;
const testDirs = [join(base, 'tests', 'unit'), join(base, 'tests', 'integration')].filter(existsSync);
const outDir = join(root, 'build', 'tests');

async function main() {
	rmSync(outDir, { recursive: true, force: true });
	mkdirSync(outDir, { recursive: true });
	const entries = testDirs.flatMap(dir => readdirSync(dir).filter(f => f.endsWith('.test.ts')).map(f => join(dir, f)));
	if (!entries.length) {
		console.error('No test files found.');
		process.exit(1);
	}
	await build({
		entryPoints: entries,
		outdir: outDir,
		bundle: true,
		format: 'esm',
		platform: 'node',
		target: 'node20',
		loader: { '.css': 'text', '.svg': 'text', '.ftl': 'text' },
		outExtension: { '.js': '.mjs' },
		alias: { papermirror: join(root, 'src') },
		nodePaths: [join(root, 'node_modules')],
		external: ['node:*']
	});
	// List the compiled files explicitly instead of passing a glob: `node
	// --test` only expands glob patterns itself from Node 21, so the glob
	// broke CI on Node 20 ("Could not find .../**/*.test.mjs").
	const compiled = [];
	const walk = (dir) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) {
				walk(path);
			}
			else if (name.endsWith('.test.mjs')) {
				compiled.push(path);
			}
		}
	};
	walk(outDir);
	if (!compiled.length) {
		console.error('No compiled test files found.');
		process.exit(1);
	}
	const result = spawnSync(process.execPath, ['--test', ...compiled], { stdio: 'inherit', shell: false, cwd: base });
	process.exit(result.status ?? 1);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
