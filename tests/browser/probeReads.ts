// 5.4: the placement probe reads each canvas once per paragraph. It used to
// read every sample point with its own 1×1 getImageData (six per line, on two
// canvases); each call costs ~0.3 ms whatever its size, so a 25-paragraph page
// took 200–350 ms in one task on device. The samples and the answers are the
// same; only the number of reads changed.
import f from '../fixtures/regression/haag2024-bottom-paragraphs.json';
import { buildStrictPage } from '../../src/ui/strictPageReplacement';
import type { SourceBlock } from '../../src/types/models';

export function checkProbeReads(): void {
	const pg = f.pages[0]!;
	const canvas = document.createElement('canvas');
	canvas.width = f.width;
	canvas.height = f.height;
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = 'white';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	// Original ink under every paragraph, so a shown translation has something to cover.
	ctx.fillStyle = 'black';
	for (const b of pg.blocks as SourceBlock[]) {
		for (const [x0, y0, x1, y1] of (b.lineRectsPdf ?? []) as [number, number, number, number][]) {
			ctx.fillRect(x0, f.height - y1, x1 - x0, y1 - y0);
		}
	}
	const built = buildStrictPage(document, {
		pageIndex: pg.page - 1,
		blocks: pg.blocks as SourceBlock[],
		translations: new Map(pg.translations.map(t => [t.id, t.translatedText])),
		final: true,
		render: { canvas, scale: 1, viewportWidth: canvas.width, viewportHeight: canvas.height, toViewport: (x, y) => [x, f.height - y] }
	})!;
	const page = built.element as HTMLElement & Record<string, any>;
	document.body.append(page);
	try {
		const pending = page.pmSettleStrict(true);
		page.pmRevert(page.pmShrinkFit(page.pmExpandFit(pending.map((b: { id: string }) => b.id))));

		const proto = CanvasRenderingContext2D.prototype;
		const original = proto.getImageData;
		let reads = 0;
		proto.getImageData = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof original>) {
			reads++;
			return original.apply(this, a);
		};
		let rows: { id: string; state: string; baseInk: boolean; maskOpaque: boolean; bitmapSampled: boolean }[];
		try {
			rows = page.pmProbe(true);
		}
		finally {
			proto.getImageData = original;
		}
		if (!rows.length) throw Error('Probe returned nothing');
		if (reads > rows.length * 2) throw Error(`Probe made ${reads} pixel reads for ${rows.length} paragraphs (at most two each)`);

		// Same answers: a shown translation sits on original ink and an opaque mask.
		const committed = rows.filter(r => r.state === 'committed');
		if (!committed.length) throw Error('Nothing placed — fixture no longer exercises the probe');
		for (const r of committed) {
			if (!r.bitmapSampled) throw Error(`${r.id}: not sampled`);
			if (!r.baseInk) throw Error(`${r.id}: no original ink found under a placed paragraph`);
			if (!r.maskOpaque) throw Error(`${r.id}: mask not opaque under a placed paragraph`);
		}
		// Sliced use (one paragraph at a time) gives the same rows.
		const sliced = rows.map(r => page.pmProbe(true, new Set([r.id]))[0]);
		for (let i = 0; i < rows.length; i++) {
			const a = rows[i]!, b = sliced[i]!;
			if (a.baseInk !== b.baseInk || a.maskOpaque !== b.maskOpaque) throw Error(`${a.id}: sliced probe differs`);
		}
	}
	finally {
		page.remove();
	}
}

// 5.4: the page is a layout boundary — measuring a paragraph inside it must
// not reflow the whole Zotero window. Size containment is only safe because
// every page carries its own pixel size; check that it still renders at it.
export function checkPageContainment(): void {
	const pg = f.pages[0]!;
	const canvas = document.createElement('canvas');
	canvas.width = f.width;
	canvas.height = f.height;
	const built = buildStrictPage(document, {
		pageIndex: pg.page - 1,
		blocks: pg.blocks as SourceBlock[],
		translations: new Map(pg.translations.map(t => [t.id, t.translatedText])),
		final: true,
		render: { canvas, scale: 1, viewportWidth: canvas.width, viewportHeight: canvas.height, toViewport: (x, y) => [x, f.height - y] }
	})!;
	const page = built.element as HTMLElement;
	document.body.append(page);
	try {
		const contain = getComputedStyle(page).contain;
		if (!/\bsize\b/.test(contain) || !/\blayout\b/.test(contain)) throw Error(`Page is not a layout boundary: contain=${contain}`);
		const r = page.getBoundingClientRect();
		if (Math.abs(r.width - f.width) > 0.5 || Math.abs(r.height - f.height) > 0.5) throw Error(`Contained page lost its size: ${r.width}×${r.height}`);
	}
	finally {
		page.remove();
	}
}
