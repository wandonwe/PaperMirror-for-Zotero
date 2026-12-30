#!/usr/bin/env node
/**
 * 5.7 · a page for judging disputed sentence links (`eval.mjs --disputes`).
 *
 *   node scripts/eval/link-review.mjs <disputes.json> <out.html>
 *   node scripts/eval/link-review.mjs --split <verdicts.json> <set>=<gold dir> [<set>=<gold dir> …]
 *
 * The page shows the text on both sides of a seam, shuffled, without saying
 * which rules or which set it comes from, and saves the reader's verdicts to a
 * file. `--split` puts them beside the gold pages as link-review.json. The page
 * holds paper text: keep it on this computer, out of the repository. Prints
 * counts only.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--split') {
	const verdicts = JSON.parse(readFileSync(args[1], 'utf8'));
	for (const spec of args.slice(2)) {
		const [set, dir] = spec.split('=');
		const own = verdicts.filter(v => v.set === set).map(({ doc, from, to, linked }) => ({ doc, from, to, linked }));
		writeFileSync(join(dir, 'link-review.json'), JSON.stringify(own, null, '\t') + '\n');
		console.log(`${set}: ${own.length} verdicts`);
	}
	process.exit(0);
}
const [input, output] = args;
if (!input || !output) {
	console.error('usage: see the header of scripts/eval/link-review.mjs');
	process.exit(2);
}
// Seams with the same words (a paper that is in the sample twice) are asked once.
const groups = new Map();
for (const d of Object.values(JSON.parse(readFileSync(input, 'utf8')))) {
	const key = `${d.before}\n${d.after}`;
	const set = d.set.split('/').filter(Boolean).pop();
	const item = groups.get(key) ?? { before: d.before, after: d.after, pages: [d.from, d.to].map(x => Number(/^p(\d+)/.exec(x)[1])), refs: [] };
	item.refs.push({ set, doc: d.doc, from: d.from, to: d.to });
	groups.set(key, item);
}
// A fixed shuffle: order by a hash of the words, so it says nothing about the source.
const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
const items = [...groups].sort((a, b) => hash(a[0]) - hash(b[0])).map(x => x[1]);
const page = readFileSync(new URL('./link-review.html', import.meta.url), 'utf8');
writeFileSync(output, page.replace('/*ITEMS*/[]', () => JSON.stringify(items).replace(/</g, '\\u003c')));
console.log(`${items.length} seams in ${resolve(output)}`);
