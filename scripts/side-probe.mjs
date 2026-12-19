// TRACE 6.0 (iOS M0.5): is a line-start glyph cut by the left clip edge when
// its box sits at a fractional x? Compares overflow hidden vs visible, per
// engine, at 8 sub-pixel x positions. Prints one SIDE line per sample.
//   node scripts/side-probe.mjs --browser webkit|firefox [--dpr 2] [--smoothing antialiased]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const opt = (n, d) => {
	const i = process.argv.indexOf('--' + n);
	return i > 0 ? process.argv[i + 1] : d;
};
const browserName = opt('browser', 'webkit'), dpr = Number(opt('dpr', '2')), smoothing = opt('smoothing', '');
const playwright = require('playwright');
const FONT = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Source Han Sans SC', 'Segoe UI', system-ui, sans-serif";
const browser = await playwright[browserName].launch();
const page = await browser.newPage({ deviceScaleFactor: dpr, viewport: { width: 400, height: 200 } });
console.log('SIDE engine', JSON.stringify({ browser: browserName, version: browser.version(), dpr, smoothing }));
const lum = png => {
	const img = PNG.sync.read(png), out = new Uint8Array(img.width * img.height);
	for (let i = 0; i < out.length; i++) out[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
	return out;
};
for (const size of [4.5, 5.25, 6, 7]) {
	for (const glyph of ['4', 'A', 'J', 'W', '若']) {
		for (let k = 0; k < 8; k++) {
			const x = 50 + k / 8;
			await page.setContent(
				`<!doctype html><body style="margin:0;background:#fff"><div id=b style="position:absolute;left:${x}px;top:40px;width:60px;height:${
					size * 2
				}px;overflow:hidden;font-family:${FONT};font-size:${size}px;line-height:1.5;color:#000;${
					smoothing ? '-webkit-font-smoothing:' + smoothing : ''
				}">${glyph}ABC</div></body>`
			);
			const clip = { x: 40, y: 30, width: 30, height: 30 };
			const hidden = lum(await page.screenshot({ clip, scale: 'device' }));
			await page.evaluate(() => {
				document.getElementById('b').style.overflow = 'visible';
			});
			const visible = lum(await page.screenshot({ clip, scale: 'device' }));
			let lost = 0, maxDiff = 0;
			for (let i = 0; i < hidden.length; i++) {
				const d = Math.abs(hidden[i] - visible[i]);
				if (d > 64) lost++;
				maxDiff = Math.max(maxDiff, d);
			}
			const m = await page.evaluate(() => {
				const b = document.getElementById('b'), r = document.createRange();
				r.setStart(b.firstChild, 0);
				r.setEnd(b.firstChild, 1);
				return { box: b.getBoundingClientRect().left, glyph: r.getClientRects()[0].left };
			});
			console.log(
				'SIDE sample',
				JSON.stringify({ size, glyph, frac: k / 8, lost, maxDiff, glyphLeftVsBox: Math.round((m.glyph - m.box) * 1000) / 1000 })
			);
		}
	}
}
await browser.close();
