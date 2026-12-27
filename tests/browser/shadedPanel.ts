import type { SourceBlock } from '../../src/types/models';
import { buildStrictPage, type StrictPageStats } from '../../src/ui/strictPageReplacement';

/**
 * 0.2 (iOS 审查 12-26): a structured abstract on a grey panel is replaced on the panel's own grey — wherever the
 * panel is light and even, by its own colour and not by the page's. A paragraph printed over a picture (a "proof"
 * mark) stays as it is, with a mark beside it and in the count: the page does not say it is all translated.
 */
export function checkShadedPanel(): void {
	const W = 595, H = 794, scale = 2;
	for (const [r, g, b] of [[230, 230, 230], [200, 224, 224], [244, 228, 240]]) {
		const canvas = document.createElement('canvas');
		canvas.width = W * scale;
		canvas.height = H * scale;
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = 'white';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = `rgb(${r},${g},${b})`;
		ctx.fillRect(40 * scale, 90 * scale, 515 * scale, 150 * scale);
		ctx.fillStyle = 'black';
		const block = (id: string, top: number): SourceBlock => {
			const rects = Array.from({ length: 8 }, (_, i) => [50, H - top - i * 14 - 10, 545, H - top - i * 14]);
			// Strokes for the letters.
			for (const l of rects) for (let x = 52; x < 540; x += 5) ctx.fillRect(x * scale, (H - l[3]! + 2) * scale, 2 * scale, 7 * scale);
			return {
				id,
				pageIndex: 0,
				order: top,
				type: 'paragraph',
				sourceText: 'Objectives: We aimed to assess the value of derived parameters as a marker of composition. Methods: Patients were included.',
				fontSize: 10,
				boundingBox: { x: 50, y: top, width: 495, height: 108 },
				lineRectsPdf: rects,
				protectedTokens: [],
				reviewFlags: [],
				glossaryTermIds: []
			} as unknown as SourceBlock;
		};
		const text = '目的：评估衍生参数作为成分标志物的价值。方法：纳入接受检查的患者，比较各组参数，并分析其诊断效能。';
		const blocks = [block('panel', 110), block('mark', 400)];
		const built = buildStrictPage(document, {
			pageIndex: 0,
			blocks,
			translations: new Map([['panel', text], ['mark', text]]),
			imageRectsPdf: [[100, H - 500, 480, H - 420]],
			final: true,
			render: { canvas, scale, viewportWidth: canvas.width, viewportHeight: canvas.height, toViewport: (x, y) => [x * scale, (H - y) * scale] }
		})!;
		document.body.append(built.element);
		const p = built.element as unknown as { pmSettleStrict(final: boolean): unknown; pmStats(): StrictPageStats };
		p.pmSettleStrict(true);
		const stats = p.pmStats(), mask = built.element.querySelector<HTMLCanvasElement>('.pm-repage-mask')!;
		const k = mask.width / (W * scale), at = mask.getContext('2d')!.getImageData(Math.round(200 * scale * k), Math.round(115 * scale * k), 1, 1).data;
		const marks = [...built.element.querySelectorAll('.pm-kept-mark')].map(m => m.getAttribute('data-pm-mark-for'));
		built.element.remove();
		if (stats.committed !== 1) throw Error(`the paragraph on the panel ${r},${g},${b} was not replaced: ${JSON.stringify(stats)}`);
		if (at[3] !== 255 || Math.max(Math.abs(at[0]! - r!), Math.abs(at[1]! - g!), Math.abs(at[2]! - b!)) > 2) {
			throw Error(`panel ${r},${g},${b}, laid over with ${[...at]}`);
		}
		if (stats.keptText !== 1 || marks.join() !== 'mark') throw Error(`the paragraph on the picture is silent: ${stats.keptText}, marks ${marks}`);
	}
}
