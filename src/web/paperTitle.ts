/** iOS library: which line of a paper is its title. */

/**
 * iOS library: what journals print above a title — the kind of article, the state of the manuscript — not its
 * name. The same expression stands in ios/DuoLeaf/PaperTitle.swift (for titles kept earlier);
 * iosReaderActions60 compares the two.
 */
// dprint-ignore
const SECTION_LABEL = /^((open access|original|regular|full length|invited|clinical|brief|short|rapid|mini|special|scientific|technical|research|review|reviews and|case|systematic) )*(articles?|papers?|research|investigations?|contributions?|communications?|reports?|reviews?|letters?|notes?|series|work|study|editorial|commentary|perspectives?|viewpoint|open access|in depth|letter to the editor|article in press|accepted manuscript|author manuscript|hhs public access|论著|综述|原著|临床研究|临床论著|病例报告)( open access)?$/;
/** A journal's own name in its masthead. */
// dprint-ignore
const JOURNAL_NAME = /^(the )?((american|british|european|international|asian|chinese|japanese|korean|canadian|indian|scandinavian|open) )*(journal|annals|archives|proceedings|bulletin|transactions|acta)( |$)/;
/** Sections of a paper, publishers and programs that end up where a title belongs. */
// dprint-ignore
const NOT_A_TITLE = /^(abstract|introduction|background|key ?points?|keywords|summary|contents lists?|available online|downloaded from|see (also|related)|doi|https?|copyright|lippincott|elsevier|springer|wiley|powerpoint|microsoft|untitled|title|document|pdf|arxiv|author|subject|layout \d)\b/;

const plainWords = (raw: string): string => raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function isSectionLabel(raw: string): boolean {
	const plain = plainWords(raw);
	if (SECTION_LABEL.test(plain)) return true;
	// "R E S E A R C H  A R T I C L E": letters set apart are a label, never a title.
	if (/^\p{L}( \p{L}){4,}$/u.test(plain)) return true;
	// "ORIGINAL RESEARCH • MUSCULOSKELETAL IMAGING", "ORIGINAL ARTICLE/Medical physics": the kind, then the journal's section.
	const [kind, ...rest] = raw.split(/\s*[•·|/]\s*|\s+[-–—]\s+/).filter(Boolean);
	return rest.length > 0 && SECTION_LABEL.test(plainWords(kind!)) && plainWords(rest.join(' ')).split(' ').length <= 4;
}

/** "ORIGINAL ARTICLE Deep learning for …": the label in capitals before a title in ordinary letters goes. */
function withoutLabel(t: string): string {
	const words = t.split(' ');
	const caps = words.findIndex(w => /\p{Ll}/u.test(w));
	for (let n = Math.min(caps, 5); n > 0; n--) {
		if (isSectionLabel(words.slice(0, n).join(' '))) return words.slice(n).join(' ').replace(/^[\s:|•·–-]+/, '').replace(/^Open Access (?=\p{Lu})/u, '');
	}
	return t;
}

/**
 * M5b: a title worth showing: not empty, not a file name or a word processor's placeholder, not the kind of
 * article, not the journal. Two words ("Medical physics", "Cardiovascular Diabetology") are a journal's section
 * or name far more often than a title: the file's name says more.
 */
export function meaningfulTitle(raw: string): string {
	const t = withoutLabel(raw.replace(/<[^<>]{1,20}>/g, '').replace(/\s+/g, ' ').trim());
	if (t.length < 8 || t.length > 300 || isSectionLabel(t)) return '';
	const plain = plainWords(t), words = plain.split(' ').length;
	if (NOT_A_TITLE.test(plain) || (words <= 9 && JOURNAL_NAME.test(plain))) return '';
	if (/\.(docx?|pdf|tex|dvi|indd|qxd|pptx?)$/i.test(t) || /^[\w.-]+$/.test(t)) return '';
	return words >= 3 || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t) ? t : '';
}

export interface TitleBlock {
	type: string;
	sourceText: string;
	/** The lines' rectangles, [x1, y1, x2, y2]: their height stands for the size of the type. */
	lineRectsPdf?: [number, number, number, number][];
}

function typeSize(b: TitleBlock): number {
	const h = (b.lineRectsPdf ?? []).map(r => Math.abs(r[3] - r[1])).sort((a, c) => a - c);
	return h[h.length >> 1] ?? 0;
}

/** The first page's blocks that make up its title, to take the translation from: "Heart Rate" and "in CT" set as two. */
export function titleBlocks<T extends TitleBlock>(title: string, firstPage: readonly T[]): T[] {
	const letters = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
	const whole = letters(title),
		parts = firstPage.filter(b => {
			const own = letters(b.sourceText);
			return own.length > 3 && (b.type === 'title' || b.type === 'heading') && (whole.includes(own) || own.includes(whole));
		});
	// All of it, or none: half a title says something else.
	return whole && parts.reduce((n, b) => n + letters(b.sourceText).length, 0) >= whole.length * 0.9 ? parts : [];
}

/**
 * The paper's title for the library. The file's own title counts when it is printed on the first page (publishers
 * leave their name or a template's there); else the largest title on the page that reads like one; else the file's.
 */
export function paperTitle(metadata: string, firstPage: TitleBlock[]): string {
	const letters = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
	const own = meaningfulTitle(metadata);
	if (own && letters(firstPage.map(b => b.sourceText).join(' ')).includes(letters(own))) return own;
	const largest = (blocks: TitleBlock[]): string => {
		let best = '', size = -1;
		for (const b of blocks) {
			const t = meaningfulTitle(b.sourceText);
			// Clearly larger only: of two alike the first is the title, the next its authors.
			if (t && typeSize(b) > size * 1.05) [best, size] = [t, typeSize(b)];
		}
		return best;
	};
	// No block was taken for a title: a few lines in type much larger than the page's.
	const sizes = firstPage.map(typeSize).filter(h => h > 0).sort((a, b) => a - b), usual = sizes[sizes.length >> 1] ?? 0;
	return largest(firstPage.filter(b => b.type === 'title')) || own
		|| largest(firstPage.filter(b => usual > 0 && typeSize(b) >= usual * 1.5 && (b.lineRectsPdf?.length ?? 0) <= 5));
}
