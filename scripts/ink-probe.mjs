// TRACE 6.0 (iOS M0.5): where each engine paints CJK and Latin glyph ink
// relative to the DOM text box and the canvas font metrics the ink guard
// (src/ui/textInkBounds.ts) uses. Prints one PROBE line per sample.
//   node scripts/ink-probe.mjs --browser webkit|firefox|chromium [--dpr 2]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const opt = (n, d) => {
	const i = process.argv.indexOf('--' + n);
	return i > 0 ? process.argv[i + 1] : d;
};
const browserName = opt('browser', 'webkit'), dpr = Number(opt('dpr', '2'));
const playwright = require('playwright');
const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "Segoe UI", system-ui, sans-serif';
const SIZES = [6, 7, 8, 9, 10.5, 12];
const TEXTS = ['血管内取栓后', '知识空白与未来研究', 'IVT后 gjpqy', '4. 对于BP'];
const OFFSETS = [0, 0.25, 0.5, 0.75];
const LINE_HEIGHTS = [1, 1.15, 1.5];
const browser = await playwright[browserName].launch();
const page = await browser.newPage({ deviceScaleFactor: dpr, viewport: { width: 900, height: 900 } });
console.log('PROBE engine', JSON.stringify({ browser: browserName, version: browser.version(), dpr }));
for (const lh of LINE_HEIGHTS) {
	for (const size of SIZES) {
		for (const text of TEXTS) {
			for (const off of OFFSETS) {
				await page.setContent(
					`<!doctype html><body style="margin:0;background:#fff"><div id=b style="position:absolute;left:20.3px;top:${40 + off}px;font-family:${
						FONT.replace(/"/g, "'")
					};font-size:${size}px;line-height:${lh};white-space:nowrap;color:#000;overflow:visible">${text}<span id=base style="display:inline-block;width:0;height:0;vertical-align:baseline"></span></div></body>`
				);
				const m = await page.evaluate(() => {
					const b = document.getElementById('b'), t = b.firstChild, r = document.createRange();
					r.selectNodeContents(t);
					const rect = r.getClientRects()[0],
						box = b.getBoundingClientRect(),
						s = getComputedStyle(b),
						base = document.getElementById('base').getBoundingClientRect().bottom;
					const ctx = document.createElement('canvas').getContext('2d');
					ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
					ctx.textBaseline = 'alphabetic';
					const mt = ctx.measureText(t.textContent);
					return {
						base,
						box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
						rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
						fontAscent: mt.fontBoundingBoxAscent,
						fontDescent: mt.fontBoundingBoxDescent,
						actualAscent: mt.actualBoundingBoxAscent,
						actualDescent: mt.actualBoundingBoxDescent,
						actualLeft: mt.actualBoundingBoxLeft,
						width: mt.width
					};
				});
				const pad = 6,
					clip = {
						x: Math.floor(m.box.left) - pad,
						y: Math.floor(m.box.top) - pad,
						width: Math.ceil(m.box.right - m.box.left) + 2 * pad,
						height: Math.ceil(m.box.bottom - m.box.top) + 2 * pad
					};
				const png = await page.screenshot({ clip, scale: 'device' });
				const { PNG } = require('pngjs');
				const img = PNG.sync.read(png);
				let top = Infinity, bottom = -Infinity, left = Infinity;
				for (let y = 0; y < img.height; y++) {
					for (let x = 0; x < img.width; x++) {
						const i = (y * img.width + x) * 4, lum = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
						if (lum < 255 - 64) {
							top = Math.min(top, y);
							bottom = Math.max(bottom, y + 1);
							left = Math.min(left, x);
						}
					}
				}
				const css = v => clip.y + v / dpr, cssx = v => clip.x + v / dpr;
				const fontH = m.fontAscent + m.fontDescent, rectH = m.rect.bottom - m.rect.top;
				const baseline = m.rect.bottom - m.fontDescent;
				const r2 = v => Math.round(v * 1000) / 1000;
				console.log(
					'PROBE sample',
					JSON.stringify({
						lh,
						size,
						text,
						off,
						// Relative to the DOM baseline (zero-size inline-block), positive = below it.
						inkBottomVsBase: r2(css(bottom) - m.base),
						inkTopVsBase: r2(css(top) - m.base),
						canvasDescent: r2(m.actualDescent),
						canvasAscent: r2(m.actualAscent),
						boxBottomVsBase: r2(m.box.bottom - m.base),
						boxTopVsBase: r2(m.box.top - m.base),
						rectBottomVsBase: r2(m.rect.bottom - m.base),
						fontDescent: r2(m.fontDescent),
						boxH: r2(m.box.bottom - m.box.top),
						rectH: r2(rectH),
						fontH: r2(fontH),
						consistent: Math.abs(fontH - rectH) <= 1,
						// Relative to the DOM text rect's bottom (positive = below it).
						predictedInkBottom: r2(baseline + m.actualDescent - m.rect.bottom),
						paintedInkBottom: r2(css(bottom) - m.rect.bottom),
						predictedInkTop: r2(baseline - m.actualAscent - m.rect.top),
						paintedInkTop: r2(css(top) - m.rect.top),
						boxBottomVsRect: r2(m.box.bottom - m.rect.bottom),
						paintedInkLeft: r2(cssx(left) - m.rect.left),
						actualLeft: r2(-m.actualLeft)
					})
				);
			}
		}
	}
}
await browser.close();
