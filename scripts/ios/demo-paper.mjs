// DuoLeaf 0.2: the paper the app comes with, to try it without a PDF or a key. Written for this app: the study
// is invented, and the paper says so on every page. The build (scripts/build-web.mjs) writes the PDF and, beside
// it, its translations and explanations (demo.json), which the reader shows in place of asking a service.
//   node scripts/ios/demo-paper.mjs out.pdf
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

/** The paper's texts, each with its Chinese ("…Before": as a sample opened with an earlier version has it, not drawn); `explain` for what the card's "Explain" shows. */
export const TEXTS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'demo-paper.json'), 'utf8'));

const W = 460, H = 620, M = 34, GUT = 18, GAP = 20, COL = (W - 2 * M - GUT) / 2;
const INK = rgb(0.1, 0.11, 0.14), GREY = rgb(0.42, 0.45, 0.5), BLUE = rgb(0.03, 0.4, 0.62);

function wrap(text, font, size, width) {
	const lines = [];
	let line = '';
	for (const word of text.split(' ')) {
		const next = line ? `${line} ${word}` : word;
		if (line && font.widthOfTextAtSize(next, size) > width) {
			lines.push(line);
			line = word;
		}
		else line = next;
	}
	return line ? [...lines, line] : lines;
}

/** Blue over green and yellow to red, as a CT colour map. */
function heat(t) {
	const stops = [[0.12, 0.17, 0.55], [0.05, 0.55, 0.75], [0.25, 0.75, 0.4], [0.98, 0.82, 0.2], [0.85, 0.16, 0.12]];
	const x = Math.min(0.999, Math.max(0, t)) * 4, i = Math.floor(x), f = x - i;
	return rgb(...stops[i].map((c, k) => c + (stops[i + 1][k] - c) * f));
}

export async function demoPdf() {
	const doc = await PDFDocument.create();
	const day = new Date(Date.UTC(2026, 11, 27));
	doc.setTitle(TEXTS.title.en);
	doc.setAuthor('DuoLeaf');
	doc.setCreationDate(day);
	doc.setModificationDate(day);
	const serif = await doc.embedFont(StandardFonts.TimesRoman), bold = await doc.embedFont(StandardFonts.TimesRomanBold);
	const sans = await doc.embedFont(StandardFonts.Helvetica), sansBold = await doc.embedFont(StandardFonts.HelveticaBold);
	let page, y, x;
	const sheet = n => {
		page = doc.addPage([W, H]);
		page.drawText(TEXTS.notice.en, { x: M, y: H - 32, size: 7.5, font: sans, color: GREY });
		page.drawText(String(n), { x: W / 2 - 2, y: 26, size: 8, font: sans, color: GREY });
		page.drawLine({ start: { x: M, y: H - 38 }, end: { x: W - M, y: H - 38 }, thickness: 0.5, color: GREY });
		y = H - 58;
		x = M;
	};
	const lines = (text, font, size, lead, width = COL, color = INK) => {
		for (const l of wrap(text, font, size, width)) {
			page.drawText(l, { x, y: y - size, size, font, color });
			y -= lead;
		}
	};
	const head = key => {
		y -= 6;
		lines(TEXTS[key].en, sansBold, 10.5, 14, COL, BLUE);
		y -= 3;
	};
	const para = key => {
		// Far enough apart to be read as paragraphs of their own, each a card of its own when it is tapped.
		lines(TEXTS[key].en, serif, 10, 13);
		y -= GAP;
	};
	const column = (n, top) => {
		x = M + n * (COL + GUT);
		y = top;
	};

	sheet(1);
	for (const l of wrap(TEXTS.title.en, sansBold, 16, W - 2 * M)) {
		page.drawText(l, { x, y: y - 16, size: 16, font: sansBold, color: INK });
		y -= 20;
	}
	y -= 4;
	page.drawText(TEXTS.author.en, { x, y: y - 10, size: 10, font: serif, color: GREY });
	y -= 30;
	let top = y;
	for (const key of ['abstract', 'background', 'methodsShort', 'resultsShort', 'conclusionShort']) key === 'abstract' ? head(key) : para(key);
	column(1, top);
	head('introduction');
	for (const key of ['intro1', 'intro2', 'intro3']) para(key);

	sheet(2);
	top = y;
	head('methods');
	for (const key of ['methods1', 'methods2', 'methods3']) para(key);
	head('results');
	para('results1');
	column(1, top);
	// The figure: a colour map with its scale, to see that pictures keep their colours.
	const cells = 24, size = (COL - 34) / cells, tall = 15;
	for (let r = 0; r < tall; r++) {
		for (let c = 0; c < cells; c++) {
			const vessel = Math.exp(-(((r - 7 - 4 * Math.sin(c / 5)) / 2.2) ** 2)), wall = 0.25 + 0.12 * Math.sin(c * 1.7 + r * 0.9);
			page.drawRectangle({ x: x + c * size, y: y - (r + 1) * size, width: size + 0.3, height: size + 0.3, color: heat(wall + 0.75 * vessel) });
		}
	}
	for (let i = 0; i < 30; i++) {
		page.drawRectangle({ x: x + COL - 26, y: y - tall * size + (i * tall * size) / 30, width: 8, height: (tall * size) / 30 + 0.3, color: heat(i / 29) });
	}
	page.drawText('600', { x: x + COL - 15, y: y - 7, size: 7, font: sans, color: INK });
	page.drawText('0', { x: x + COL - 15, y: y - tall * size, size: 7, font: sans, color: INK });
	y -= tall * size + 8;
	lines(TEXTS.figure.en, sans, 8, 10.5);
	y -= 14;
	lines(TEXTS.table.en, sans, 8, 10.5);
	y -= 4;
	const at = [0, 88, 138];
	const rule = w => page.drawLine({ start: { x, y }, end: { x: x + COL, y }, thickness: w, color: INK });
	rule(0.9);
	for (const [i, row] of TEXTS.rows.entries()) {
		row.forEach((cell, c) => page.drawText(cell.en ?? cell, { x: x + at[c] + 2, y: y - 11, size: 8, font: i ? sans : sansBold, color: INK }));
		y -= 16;
		if (!i) rule(0.5);
	}
	rule(0.9);
	y -= 16;
	para('results2');
	para('results3');

	sheet(3);
	top = y;
	head('discussion');
	for (const key of ['discussion1', 'discussion2', 'discussion3']) para(key);
	column(1, top);
	head('limitations');
	para('limitations1');
	head('conclusion');
	para('conclusion1');
	head('about');
	para('about1');
	return doc.save();
}

/** What demo.json holds: every text by its English, in both Chinese scripts. */
export function demoTexts() {
	const all = [...Object.entries(TEXTS).filter(([k]) => k !== 'rows').map(([, t]) => t), ...TEXTS.rows.flat().filter(c => c.en)];
	const one = script => Object.fromEntries(all.map(t => [t.en, t[script]]));
	const why = script =>
		Object.fromEntries(all.filter(t => t.explain).map(t => [t.en, t.explain.map(s => ({ label: s.label[script], text: s.text[script] }))]));
	return { 'zh-CN': one('hans'), 'zh-TW': one('hant'), explain: { 'zh-CN': why('hans'), 'zh-TW': why('hant') } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(process.argv[2] ?? 'demo.pdf', await demoPdf());
