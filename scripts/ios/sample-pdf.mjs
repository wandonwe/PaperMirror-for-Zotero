// TRACE 6.0 (iOS M2a): a synthetic three-page "paper" for the simulator run.
// Its text is written for this test (no published paper is used); a title,
// two columns, headings, a small table and references, so the reader has the
// usual shapes to draw.  node scripts/ios/sample-pdf.mjs out.pdf [pages]
// M5a: more pages (e.g. 48) repeat the middle page, for the memory test.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const out = process.argv[2] ?? 'sample.pdf';
const PAGES = Math.max(3, Number(process.argv[3]) || 3);
const doc = await PDFDocument.create();
doc.setTitle('PaperMirror sample');
const font = await doc.embedFont(StandardFonts.TimesRoman);
const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
const W = 612, H = 792, M = 54, GUT = 18, COL = (W - 2 * M - GUT) / 2;

const sentences = [
	'We describe a reading aid that keeps the layout of the original page while it shows a translation in place.',
	'Each block of text is located on the page, translated as a whole paragraph, and set back into the space it came from.',
	'Tables, formulas and figure captions keep their position, so a reader can check a value against the source at a glance.',
	'When a translation does not fit, the original stays visible and the translation is listed beside the page instead.',
	'We measured how often blocks fit, how often glyphs were cut at the edge of their box, and how long a page took to draw.',
	'The results were stable across page sizes and zoom levels, and no block lost text between the request and the page.'
];
const wrap = (text, f, size, width) => {
	const words = text.split(' '), lines = [];
	let line = '';
	for (const w of words) {
		const next = line ? line + ' ' + w : w;
		if (f.widthOfTextAtSize(next, size) > width && line) {
			lines.push(line);
			line = w;
		} else line = next;
	}
	if (line) lines.push(line);
	return lines;
};

for (let p = 0; p < PAGES; p++) {
	// First, middle and last page; the middle one repeats in a longer file.
	const kind = p === 0 ? 0 : p === PAGES - 1 ? 2 : 1;
	const page = doc.addPage([W, H]);
	let top = H - M;
	if (p === 0) {
		for (const l of wrap('Keeping the Page: A Study of In-Place Translation for Close Reading', bold, 18, W - 2 * M)) {
			page.drawText(l, { x: M, y: top - 18, size: 18, font: bold });
			top -= 24;
		}
		page.drawText('A. Author, B. Author', { x: M, y: top - 14, size: 11, font });
		top -= 34;
	}
	page.drawText(String(p + 1), { x: W / 2 - 3, y: 30, size: 9, font });
	for (let c = 0; c < 2; c++) {
		let y = top;
		const x = M + c * (COL + GUT);
		const sections = [[['Introduction'], ['Methods']], [['Results'], ['Discussion']], [['Conclusion'], ['References']]][kind][c];
		// Text stops above the footer; what does not fit is left out.
		const room = () => y > M + 24;
		for (const [s, heading] of sections.entries()) {
			if (!room()) break;
			page.drawText(`${p * 2 + c + 1}. ${heading}`, { x, y: y - 12, size: 11, font: bold });
			y -= 22;
			if (heading === 'References') {
				for (let r = 1; r <= 12 && room(); r++) {
					for (const l of wrap(
						`${r}. Author A, Author B. A title of a cited work about page layout, part ${r}. J Test Doc. 20${10 + r};${r}:1-${r + 8}.`,
						font,
						8,
						COL
					)) {
						page.drawText(l, { x, y: y - 8, size: 8, font });
						y -= 10;
					}
					y -= 3;
				}
				continue;
			}
			for (let k = 0; k < (kind === 1 && c === 0 ? 3 : 6) && room(); k++) {
				const para = sentences.slice(k % 3, k % 3 + 4).join(' ');
				for (const l of wrap(para, font, 10, COL)) {
					if (!room()) break;
					page.drawText(l, { x, y: y - 10, size: 10, font });
					y -= 12.5;
				}
				y -= 6;
			}
			if (kind === 1 && c === 0 && s === 0 && y > M + 110) {
				// A small ruled table.
				const rows = [['Measure', 'Value'], ['Blocks placed', '421'], ['Glyphs cut', '0'], ['Draw time (ms)', '38']];
				page.drawLine({ start: { x, y: y - 2 }, end: { x: x + COL, y: y - 2 }, thickness: 0.8, color: rgb(0, 0, 0) });
				for (const [i, [a, b]] of rows.entries()) {
					page.drawText(a, { x: x + 4, y: y - 14, size: 9, font: i ? font : bold });
					page.drawText(b, { x: x + COL - 50, y: y - 14, size: 9, font: i ? font : bold });
					y -= 16;
					if (!i) page.drawLine({ start: { x, y: y + 1 }, end: { x: x + COL, y: y + 1 }, thickness: 0.4, color: rgb(0, 0, 0) });
				}
				page.drawLine({ start: { x, y: y - 1 }, end: { x: x + COL, y: y - 1 }, thickness: 0.8, color: rgb(0, 0, 0) });
				page.drawText('Table 1. Results of the test run.', { x, y: y - 14, size: 9, font });
				y -= 28;
			}
		}
	}
}
writeFileSync(out, await doc.save());
console.log(`sample PDF: ${out}`);
