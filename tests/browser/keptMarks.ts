// 5.3 (审核 G4): paragraphs kept in the original carry a persistent mark — a
// thin line just left of the paragraph (solid: did not fit; dashed: not
// translated) that names the reason on hover. Before, they only flashed for
// two seconds after「查看译文」, and a pending paragraph must not look failed.
import f from '../fixtures/regression/haag2024-bottom-paragraphs.json';
import { buildStrictPage, KEPT_MARK_OFFSET } from '../../src/ui/strictPageReplacement';
import { getString } from '../../src/utils/l10n';
import { pixelBox } from '../../src/ui/translatedPageView';
import type { SourceBlock } from '../../src/types/models';

function build(translations: Map<string, string>, final: boolean) {
	const pg = f.pages[0]!;
	const canvas = document.createElement('canvas');
	canvas.width = f.width;
	canvas.height = f.height;
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = 'white';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	const built = buildStrictPage(document, {
		pageIndex: pg.page - 1,
		blocks: pg.blocks as SourceBlock[],
		translations,
		final,
		render: { canvas, scale: 1, viewportWidth: canvas.width, viewportHeight: canvas.height, toViewport: (x, y) => [x, f.height - y] }
	})!;
	document.body.append(built.element);
	return built.element as HTMLElement & Record<string, any>;
}

export function checkKeptMarks(): void {
	const pg = f.pages[0]!;
	const all = new Map(pg.translations.map(t => [t.id, t.translatedText]));
	const [missingId, revertId] = pg.translations.map(t => t.id);
	if (!missingId || !revertId) throw Error('Fixture needs two translated paragraphs');
	const partial = new Map(all);
	partial.delete(missingId);

	// Mid-translation: a paragraph without a translation yet is pending, not failed.
	const draft = build(partial, false);
	if (draft.querySelector('.pm-kept-mark')) throw Error('Incremental redraw marked a pending paragraph');
	draft.remove();

	const page = build(partial, true);
	const pending = page.pmSettleStrict(true);
	page.pmRevert(page.pmShrinkFit(page.pmExpandFit(pending.map((b: { id: string }) => b.id))));
	const failed = page.querySelector(`.pm-kept-mark[data-pm-mark-for="${missingId}"]`) as HTMLElement | null;
	if (!failed) throw Error('No mark on the paragraph the service did not translate');
	if (failed.getAttribute('data-pm-kept') !== 'failed') throw Error('Wrong mark kind for an untranslated paragraph');
	if (failed.title !== getString('papermirror-kept-mark-failed')) throw Error(`Mark tooltip: ${failed.title}`);
	if (failed.getAttribute('aria-label') !== failed.title) throw Error('Screen readers do not get the reason');
	if (getComputedStyle(failed, '::before').borderLeftStyle !== 'dashed') throw Error('Untranslated mark is not dashed');

	// Geometry: just left of the paragraph's box, same top and height, never on its text.
	const pageRect = page.getBoundingClientRect();
	const block = (pg.blocks as SourceBlock[]).find(b => b.id === missingId)!;
	const box = pixelBox(
		block,
		{
			canvas: document.createElement('canvas'),
			scale: 1,
			viewportWidth: f.width,
			viewportHeight: f.height,
			toViewport: (x: number, y: number) => [x, f.height - y]
		} as any,
		1
	);
	const left = box.left, top = box.top;
	const r = failed.getBoundingClientRect();
	if (Math.abs(r.left - pageRect.left - Math.max(0, left - KEPT_MARK_OFFSET)) > 1) {
		throw Error(`Mark not beside the paragraph: ${r.left - pageRect.left} vs ${left}`);
	}
	if (r.right - pageRect.left > left + .5) throw Error('Mark reaches into the paragraph');
	if (Math.abs(r.top - pageRect.top - top) > 1 || Math.abs(r.height - box.height) > 1) throw Error('Mark does not span the paragraph');
	// Hover reaches the mark (the layer itself never takes the pointer).
	const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 5));
	if (hit !== failed) throw Error(`Hover lands on ${(hit as HTMLElement | null)?.className}`);

	// A translated paragraph that is given up on gets a solid mark naming why.
	page.pmRevert([revertId]);
	const unfit = page.querySelector(`.pm-kept-mark[data-pm-mark-for="${revertId}"]`) as HTMLElement | null;
	if (!unfit) throw Error('No mark on a paragraph kept because it did not fit');
	if (unfit.getAttribute('data-pm-kept') !== 'unfit') throw Error('Wrong mark kind for a paragraph that did not fit');
	if (getComputedStyle(unfit, '::before').borderLeftStyle !== 'solid') throw Error('Did-not-fit mark is not solid');
	if (!unfit.title.startsWith(getString('papermirror-kept-mark-unfit', { reason: '' }).split('（')[0]!.split('(')[0]!)) {
		throw Error(`Tooltip: ${unfit.title}`);
	}

	// Marks never sit on shown translations.
	for (const node of Array.from(page.querySelectorAll('.pm-repage-block')) as HTMLElement[]) {
		if (node.getAttribute('data-pm-unfit') === 'true' || node.style.visibility === 'hidden') continue;
		const n = node.getBoundingClientRect();
		for (const mark of Array.from(page.querySelectorAll('.pm-kept-mark'))) {
			const m = mark.getBoundingClientRect();
			if (m.left < n.right && n.left < m.right && m.top < n.bottom && n.top < m.bottom) {
				throw Error(`Mark overlaps the shown translation of ${node.getAttribute('data-pm-block')}`);
			}
		}
	}
	// Every mark belongs to a paragraph that is actually kept.
	const marked = Array.from(page.querySelectorAll('.pm-kept-mark')).map(m => m.getAttribute('data-pm-mark-for'));
	for (const id of marked) {
		const node = page.querySelector(`[data-pm-block="${id}"]`) as HTMLElement | null;
		if (id !== missingId && node?.getAttribute('data-pm-unfit') !== 'true') throw Error(`Mark on a placed paragraph: ${id}`);
	}
	page.remove();

	// With every paragraph translated and placed there are no marks.
	const clean = build(all, true);
	const p2 = clean.pmSettleStrict(true);
	clean.pmRevert(clean.pmShrinkFit(clean.pmExpandFit(p2.map((b: { id: string }) => b.id))));
	const leftover = Array.from(clean.querySelectorAll('.pm-kept-mark')).filter(m => {
		const node = clean.querySelector(`[data-pm-block="${m.getAttribute('data-pm-mark-for')}"]`);
		return node?.getAttribute('data-pm-unfit') !== 'true';
	});
	if (leftover.length) throw Error('Mark left on a placed paragraph');
	clean.remove();
}
