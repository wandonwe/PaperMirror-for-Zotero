/**
 * Takes a version of the TRACE PDF engine into vendor/ and pins it in package.json.
 *   npm run engine -- 1.2.0           from its GitHub release (checked against SHA256SUMS)
 *   npm run engine -- ../trace-pdf    a working copy, packed as it is; the archive is named after its commit
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'wandonwe/trace-pdf';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), vendor = join(root, 'vendor'), what = process.argv[2];
if (!what) {
	console.error('npm run engine -- <version | folder>');
	process.exit(1);
}
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
mkdirSync(vendor, { recursive: true });
let file;
if (existsSync(join(resolve(what), 'package.json'))) {
	const dir = resolve(what);
	run('npm', ['run', '-s', 'build'], dir);
	file = JSON.parse(run('npm', ['pack', '--json'], dir))[0].filename;
	// Between releases the version number stays: the commit tells one archive from another ("-work": not committed).
	const git = (...args) => run('git', args, dir).trim(), packed = file;
	file = packed.replace(/\.tgz$/, git('status', '--porcelain') ? '-work.tgz' : `-g${git('rev-parse', '--short=10', 'HEAD')}.tgz`);
	renameSync(join(dir, packed), join(vendor, file));
}
else {
	file = `trace-pdf-${what}.tgz`;
	run('gh', ['release', 'download', `v${what}`, '-R', REPO, '-p', file, '-p', 'SHA256SUMS', '-D', vendor, '--clobber']);
	const sum = createHash('sha256').update(readFileSync(join(vendor, file))).digest('hex'), sums = join(vendor, 'SHA256SUMS');
	if (!readFileSync(sums, 'utf8').includes(`${sum}  ${file}`)) throw new Error(`${file}: the hash is not the release's`);
	rmSync(sums);
}
for (const old of readdirSync(vendor)) if (/^trace-pdf-.*\.tgz$/.test(old) && old !== file) rmSync(join(vendor, old));
const path = join(root, 'package.json'), pkg = JSON.parse(readFileSync(path, 'utf8'));
pkg.dependencies['trace-pdf'] = `file:vendor/${file}`;
writeFileSync(path, JSON.stringify(pkg, null, '\t') + '\n');
// The hash of a file of the same name may have changed: make npm read it again.
const lockPath = join(root, 'package-lock.json'), lock = JSON.parse(readFileSync(lockPath, 'utf8'));
delete lock.packages['node_modules/trace-pdf'];
writeFileSync(lockPath, JSON.stringify(lock, null, '\t') + '\n');
rmSync(join(root, 'node_modules', 'trace-pdf'), { recursive: true, force: true });
run('npm', ['install', '--no-audit', '--no-fund']);
console.log(`engine: ${file} (${JSON.parse(readFileSync(join(root, 'node_modules', 'trace-pdf', 'package.json'), 'utf8')).version})`);
