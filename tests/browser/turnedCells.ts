import { buildStrictPage, probeStrictPlacement } from '../../src/ui/strictPageReplacement';
import { createTextInkGuard } from '../../src/ui/textInkBounds';
import type { SourceBlock } from '../../src/types/models';

/**
 * 5.6 acceptance (3386 p9): the column heads of a table printed sideways, one
 * line each, their lines packed side by side with less than a point between
 * them. One line of such a cell is as thick as its box is wide; judged by the
 * box's height (the length of the line) it was never given the tight step that
 * fits, and "组", "1区" stayed in English.
 */
export function checkTurnedCells(gallery?: HTMLElement): void {
	const W = 595,
		H = 794,
		words = [['Group', '组'], ['After agreement', '达成一致后'], ['Zone 1', '1区'], ['Tibia lateral', '胫骨侧位'], ['Zone 2', '2区']] as const;
	for (const scale of [1, 1.333, 1.8]) {
		const canvas = document.createElement('canvas');
		canvas.width = W * scale;
		canvas.height = H * scale;
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = 'white';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		// Rules on both sides of the heads: no room to widen into.
		ctx.fillStyle = 'black';
		words.forEach((_, i) => {
			ctx.fillRect((199.6 + i * 14) * scale, 100 * scale, 0.5 * scale, 190 * scale);
			ctx.fillRect((207.2 + i * 14) * scale, 100 * scale, 0.5 * scale, 190 * scale);
		});
		const blocks = words.map(([source], i) => {
			const x = 200.2 + i * 14, y = 110;
			return {
				id: `p8-rot-${i}`,
				pageIndex: 8,
				order: i,
				type: 'paragraph',
				sourceText: source,
				fontSize: 6.5,
				textTurn: 90,
				tableId: 't',
				tableRow: i,
				tableCol: 0,
				boundingBox: { x, y, width: 6.62, height: 170 },
				lineRectsPdf: [[x, H - y - 170, x + 6.62, H - y]],
				protectedTokens: [],
				reviewFlags: [],
				glossaryTermIds: []
			} as unknown as SourceBlock;
		});
		const built = buildStrictPage(document, {
			pageIndex: 8,
			blocks,
			translations: new Map(words.map(([, t], i) => [`p8-rot-${i}`, t])),
			render: { canvas, scale, viewportWidth: canvas.width, viewportHeight: canvas.height, toViewport: (x, y) => [x * scale, (H - y) * scale] }
		})!;
		const place = document.createElement('div');
		// In the gate's gallery its pixels are compared too (gate/matrix.ts).
		if (gallery) place.setAttribute('data-gate-page', `turned@${scale}`);
		place.style.cssText = `position:relative;width:${W * scale}px;height:${H * scale}px`;
		place.append(built.element);
		(gallery ?? document.body).append(place);
		const p = built.element as any;
		const pending = p.pmSettleStrict(true);
		p.pmRevert(p.pmShrinkFit(p.pmExpandFit(pending.map((b: any) => b.id))));
		const kept = probeStrictPlacement(built.element, false)!.filter(b => b.state !== 'committed');
		const sizes = kept.map(b => {
			const node = Array.from(built.element.querySelectorAll<HTMLElement>('[data-pm-text-turn]')).find(n => n.getAttribute('data-pm-block') === b.id);
			if (!node) return '';
			const tight = ['6.5px', '5.72px', '5.33px'].flatMap(size =>
				['0.92', '1', '1.02', '1.24'].map(lh => {
					node.style.fontSize = size;
					node.style.lineHeight = lh;
					const guard = createTextInkGuard(document), ok = guard(node), f = guard.failure(node);
					return `${size}/${lh}: ${node.scrollWidth}x${node.scrollHeight} ${
						ok ? 'ink ok' : `ink ${f?.topOverflow.toFixed(2)}/${f?.bottomOverflow.toFixed(2)}`
					}`;
				})
			);
			const ctx = document.createElement('canvas').getContext('2d')!;
			ctx.font = `100px ${getComputedStyle(node).fontFamily}`;
			const glyphs = [...node.textContent!].map(c => {
				const m = ctx.measureText(c);
				return [c, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent].map(v =>
					typeof v === 'number' ? v.toFixed(0) : v
				).join('/');
			});
			return ` client ${node.clientWidth}x${node.clientHeight} ${tight.join(' ; ')} ${glyphs.join(' ')}`;
		});
		if (!gallery) place.remove();
		if (kept.length) {
			throw Error(`turned heads left in the original at ${scale}: ${kept.map((b, i) => `${b.id} ${b.abandonReason ?? b.state}${sizes[i]}`).join(', ')}`);
		}
	}
}
