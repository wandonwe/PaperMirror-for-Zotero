/**
 * The plugin's own surfaces (toolbar, side pane, overlay, scroll sync) in a real browser.
 *   node scripts/browser-gate.mjs [--browser firefox|chromium]
 * Zotero is built on Firefox, so Firefox is the engine that counts. Needs Playwright:
 *   npm i --no-save playwright && npx playwright install --with-deps firefox
 * How translations are placed on the page is gated in the engine's repository (trace-pdf, npm run gate).
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = process.argv.indexOf('--browser'), name = at > 0 ? process.argv[at + 1] : 'firefox';
const root = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url);
const dir = mkdtempSync(join(tmpdir(), 'pm-gate-'));
await build({
	entryPoints: [join(root, 'tests/browser/gate/suiteEntry.ts')],
	bundle: true,
	platform: 'browser',
	format: 'iife',
	outfile: join(dir, 'gate.js'),
	loader: { '.css': 'text', '.svg': 'text', '.ftl': 'text' },
	logLevel: 'error'
});
const css = [require.resolve('trace-pdf/typeset/page.css'), join(root, 'src/ui/styles/translationPane.css')].map(f => readFileSync(f, 'utf8')).join('\n');
writeFileSync(join(dir, 'gate.html'), `<!doctype html><meta charset="utf-8"><style>${css}</style><script defer src="gate.js"></script>`);
const browser = await require('playwright')[name].launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
page.on('pageerror', e => console.error('page error', e.message));
await page.goto('file://' + join(dir, 'gate.html'));
await page.waitForSelector('#result[data-done]', { state: 'attached', timeout: 120000 });
const rows = JSON.parse(await page.textContent('#result'));
await browser.close();
for (const r of rows) console.log(`GATE ${r.ok ? 'ok  ' : 'FAIL'} ${r.n}${r.ok ? '' : ' ' + r.e}`);
process.exit(rows.every(r => r.ok) ? 0 : 1);
