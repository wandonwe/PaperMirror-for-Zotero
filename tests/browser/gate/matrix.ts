import { assignPageRegions } from '../../../src/reader/pageRegions';
import { checkOwnedRegions } from '../ownedRegions';
import { checkTurnedCells } from '../turnedCells';
import fixtures from '../../fixtures/regression/real-translations.json';
import { buildStrictPage } from '../../../src/ui/strictPageReplacement';
import { showUnplacedTranslations } from '../../../src/ui/unplacedTranslations';
import { createTextInkGuard, rasterGuardTuning } from '../../../src/ui/textInkBounds';
import type { SourceBlock } from '../../../src/types/models';
/**
 * Browser gate: lays out the real-translation fixtures at three zoom levels
 * with the production placement code and reports how many blocks are shown.
 * Unlike the unit tests this runs real layout and real canvas text metrics,
 * so it must run in the engine Zotero uses: Zotero is built on Firefox, and
 * Chromium rounds canvas text metrics differently. Every page stays in the
 * document so the runner can compare clipped and unclipped pixels afterwards.
 */
function inkDiagOf(root: Element, abandoned: { id: string; reason: string }[]) {
	const guard = createTextInkGuard(document);
	const r2 = (v: number) => Math.round(v * 1000) / 1000;
	return abandoned.filter(a => /glyph-bounds|ink/.test(a.reason)).slice(0, 12).map(a => {
		const node = root.querySelector(`[data-pm-block="${CSS.escape(a.id)}"]`) as HTMLElement | null;
		if (!node) return { id: a.id, reason: a.reason, missing: true };
		const fits = guard(node), f = guard.failure(node), cs = getComputedStyle(node), box = node.getBoundingClientRect();
		return {
			id: a.id,
			reason: a.reason,
			fits,
			failure: f &&
				{
					top: r2(f.topOverflow),
					bottom: r2(f.bottomOverflow),
					left: f.leftOverflow && r2(f.leftOverflow),
					right: f.rightOverflow && r2(f.rightOverflow),
					side: f.side,
					glyph: (node.textContent ?? '').slice(f.offset, f.offset + 2),
					font: f.font
				},
			font: cs.fontSize + '/' + cs.lineHeight,
			boxH: r2(box.height),
			gutter: node.hasAttribute('data-pm-gutter'),
			paddingLeft: cs.paddingLeft,
			inlinePaddingLeft: node.style.paddingLeft,
			flowPieces: node.querySelectorAll('.pm-flow-piece').length,
			text: (node.textContent ?? '').slice(0, 16)
		};
	});
}

export async function runMatrix(): Promise<unknown[]> {
	const tuning = (window as any).pmGateTuning as { bleed?: number; tie?: number } | undefined;
	if (tuning) {
		rasterGuardTuning.bleed = tuning.bleed ?? 0;
		rasterGuardTuning.tie = tuning.tie ?? 0;
	}
	checkOwnedRegions();
	const gallery = document.createElement('div');
	gallery.id = 'real-translation-gallery';
	gallery.style.cssText = 'display:flex;flex-wrap:wrap;align-items:start;gap:16px';
	document.body.prepend(gallery);
	const outputs: unknown[] = [];
	for (const [fixtureIndex, f] of fixtures.entries()) {
		// 5.2 (审核 #5): two fixtures are page 40 of different corpora; the scene name
		// carries the fixture index so the pixel pass finds each one, not the first twice.
		const sceneOf = (scale: number) => `f${fixtureIndex}:p${f.page}@${scale}`;
		const img = new Image();
		await new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(Error('fixture image missing'));
			img.src = (window as any).realTranslationImages[f.page];
		});
		for (const scale of [1, .75, 1.0266666666666666]) {
			const canvas = document.createElement('canvas');
			canvas.width = f.width * scale;
			canvas.height = f.height * scale;
			canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
			const blocks = assignPageRegions(f.blocks as SourceBlock[], f.height), translations = new Map(f.translations.map(t => [t.id, t.translatedText]));
			const built = buildStrictPage(document, {
				pageIndex: f.page - 1,
				blocks,
				translations,
				imageRectsPdf: (f as any).imageRectsPdf,
				render: {
					canvas,
					viewportWidth: canvas.width,
					viewportHeight: canvas.height,
					scale,
					toViewport: (x, y) => [(x - ((f as any).offsetX ?? 0)) * scale, (f.height + ((f as any).offsetY ?? 0) - y) * scale]
				}
			})!;
			built.element.setAttribute('data-gate-page', sceneOf(scale));
			gallery.append(built.element);
			const p = built.element as any;
			const initial = p.pmSettleStrict(true), expanded = p.pmExpandFit(initial.map((b: any) => b.id));
			const still = p.pmShrinkFit(expanded);
			p.pmRevert(still);
			p.pmGeometryAudit();
			if (f.page === 19) {
				const middle = built.element.querySelector('[data-pm-block="page-18-region-1"]')!;
				const right = built.element.querySelector('[data-pm-block="page-18-region-2"]')!;
				const ink = right.querySelector('.pm-flow-piece') ?? right;
				if (ink.getBoundingClientRect().left - middle.getBoundingClientRect().right < 11 * scale - 1) {
					throw Error('Bae p50: old footer contaminated the inter-column gutter');
				}
			}
			const finalAudit = p.pmGeometryAudit();
			if (finalAudit.violations) throw Error('Real translation overlaps after audit on page ' + f.page);
			const minimum = (f as any).minimumCommitted ?? (f.page === 35 ? 30 : f.page === 40 ? 15 : f.page === 27 ? 10 : 38);
			const abandoned = p.pmAbandoned() as { id: string; reason: string }[];
			const nodes = Array.from(built.element.querySelectorAll('[data-pm-block]')) as HTMLElement[];
			// Every actual service response is either fully retained in its rendering node
			// or accounted for by an explicit preserve/placement reason (never silently lost).
			for (const [id, text] of translations) {
				const block = blocks.find(b => b.id === id);
				if (!block || block.translationMode === 'preserve') continue;
				const node = nodes.find(n => n.getAttribute('data-pm-block') === id);
				const parts = nodes.filter(n => n.getAttribute('data-pm-block')?.startsWith(id + '::p'));
				if (!node && !parts.length && !abandoned.some(a => a.id === id)) throw Error('Unaccounted real translation ' + id);
				if (
					parts.length &&
					parts.map(n => n.textContent).join('').replace(/\s/g, '') !== text.replace(/⟦\/?(?:b|i|sup|sub)⟧/g, '').replace(/\s/g, '')
				) throw Error('Split translation lost text ' + id);
				if (node && node.textContent !== text.replace(/⟦\/?(?:b|i|sup|sub)⟧/g, '')) throw Error('Real translation text changed ' + id);
			}
			const rows = abandoned.flatMap(a => {
				const block = blocks.find(b => b.id === a.id), text = translations.get(a.id);
				return block && text && a.reason !== 'echo' ? [{ source: block.sourceText, translation: text, reason: a.reason }] : [];
			});
			if (rows.length) {
				if (!showUnplacedTranslations(document, rows, f.page)) throw Error('Unplaced entry missing');
				const panel = document.getElementById('pm-unplaced-translations')!;
				for (const row of rows) if (!panel.textContent?.includes(row.translation)) throw Error('Unplaced viewer truncated text');
				panel.querySelector('button')!.click();
				if (document.getElementById('pm-unplaced-translations')) throw Error('Unplaced viewer did not close');
			}
			outputs.push({
				scene: sceneOf(scale),
				minimum,
				fail: p.pmStats().committed < minimum,
				page: f.page,
				scale,
				stats: p.pmStats(),
				unplaced: abandoned.filter(a => a.reason !== 'echo').map(a => ({ id: a.id, reason: a.reason })),
				// TRACE 6.0 (iOS M0.5, gate --ink-diag): what the ink guard says about abandoned blocks as they were left.
				...((window as unknown as { pmInkDiag?: boolean }).pmInkDiag ? { inkDiag: inkDiagOf(built.element, abandoned) } : {})
			});
		}
	}
	// Heads of a table printed sideways (3386 p9): laid out here so the pixel pass checks them; not counted with the fixtures.
	checkTurnedCells(gallery);
	return outputs;
}
