import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_MARK_SHAPES, createBrandMark } from '../../src/ui/brandMark';

// The in-app miniature is the large mark on the 16px grid: every rect and the
// link dot must be the matching shape of assets/icons/icon.svg divided by 8,
// in the same colour, so the toolbar, the pane and the add-on icon cannot drift.
const icon = readFileSync(join(process.cwd(), 'assets/icons/icon.svg'), 'utf8');
const attrsOf = (tag: string): Record<string, string>[] =>
	[...icon.matchAll(new RegExp(`<${tag}\\b([^>]*)/>`, 'g'))].map(m =>
		Object.fromEntries([...m[1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1]!, a[2]!]))
	);
const near = (a: string, b: string): boolean => Math.abs(Number(a) * 8 - Number(b)) <= 0.5;

test('every miniature row is the matching row of icon.svg ÷ 8, same colour', () => {
	const big = attrsOf('rect').filter(r => r.rx);
	const rows = BRAND_MARK_SHAPES.filter(([n]) => n === 'rect').map(([, a]) => a);
	assert.ok(rows.length >= 6);
	for (const r of rows) {
		const match = big.find(b => near(r.x!, b.x!) && near(r.y!, b.y!) && near(r.width!, b.width!) && near(r.height!, b.height!));
		assert.ok(match, `no icon.svg row for ${JSON.stringify(r)}`);
		assert.equal(r.fill, match!.fill, `colour of row at y=${r.y}`);
	}
});

test('the link dot and the gradient match icon.svg', () => {
	const [dot] = attrsOf('circle');
	const mini = BRAND_MARK_SHAPES.find(([n]) => n === 'circle')![1];
	assert.ok(near(mini.cx!, dot!.cx!) && near(mini.cy!, dot!.cy!), 'same place: on the spine, on the linked row');
	// At 16px the dot is drawn up to a quarter larger so it does not vanish.
	const ratio = Number(mini.r) * 8 / Number(dot!.r);
	assert.ok(ratio >= 1 && ratio <= 1.25, `dot radius ratio ${ratio}`);
	assert.equal(mini.fill, dot!.fill);
	const stops = [...icon.matchAll(/<linearGradient id="pmSheet"[\s\S]*?<\/linearGradient>/g)][0]![0];
	const svg = createBrandMark(fakeDoc() as unknown as Document, 'g1') as unknown as FakeEl;
	const colours = svg.find('stop').map(s => s.attrs['stop-color']);
	assert.deepEqual(colours, [...stops.matchAll(/stop-color="([^"]+)"/g)].map(m => m[1]));
});

test('each caller gets its own gradient id', () => {
	const doc = fakeDoc() as unknown as Document;
	for (const id of ['pm-cmp-grad', 'pm-brand-grad']) {
		const svg = createBrandMark(doc, id) as unknown as FakeEl;
		assert.equal(svg.find('linearGradient')[0]!.attrs.id, id);
		assert.ok(svg.find('path').some(p => p.attrs.fill === `url(#${id})`), 'the translation page uses this id');
		assert.ok(!JSON.stringify(svg.find('path').map(p => p.attrs)).includes('{grad}'));
	}
});

class FakeEl {
	attrs: Record<string, string> = {};
	children: FakeEl[] = [];
	constructor(readonly name: string) {}
	setAttribute(k: string, v: string): void {
		this.attrs[k] = v;
	}
	appendChild(c: FakeEl): FakeEl {
		this.children.push(c);
		return c;
	}
	find(name: string): FakeEl[] {
		return this.children.flatMap(c => [...(c.name === name ? [c] : []), ...c.find(name)]);
	}
}
function fakeDoc() {
	return { createElementNS: (_ns: string, n: string) => new FakeEl(n) };
}
