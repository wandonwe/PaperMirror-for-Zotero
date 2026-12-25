/**
 * TRACE 6.0 (iOS M5b): what a tapped paragraph's sheet and the reader's menu
 * can do, with the plugin's own code: a deep explanation of the passage
 * (explainer.ts), and the translated PDF (translatedPdfBuilder.ts, the
 * plugin's bundled CJK font).
 */
import { buildTranslatedPdf, setFontSource, type PageTranslationData } from '../pdfgen/translatedPdfBuilder';
import { explainText, parseExplanationSections, type ExplanationSection } from '../translation/explainer';
import { providerSettingsFromPrefs } from '../translation/providerSettings';
import { getProvider } from '../translation/providers/registry';
import { displayTranslations, type PageTranslationState } from '../translation/translationManager';
import { getPref } from '../utils/prefs';
import { providerId } from './translateSession';

/** The language an explanation is written in: the target language, as the plugin chooses it. */
export function explanationTarget(): string {
	const target = getPref<string>('targetLanguage', 'auto');
	return target && target !== 'auto' ? target : 'zh-CN';
}

/** A passage explained (sentence structure, key terms, abbreviations), in sections. */
export async function explainPassage(text: string, documentTitle?: string): Promise<ExplanationSection[]> {
	const id = providerId();
	const raw = await explainText(getProvider(id), await providerSettingsFromPrefs(id), { text, targetLanguage: explanationTarget(), documentTitle });
	const sections = parseExplanationSections(raw);
	return sections.length ? sections : [{ label: '', text: raw }];
}

/** The pages to export: every translated page shown, with the translations as displayed (shortened ones included). */
export function exportPages(states: Iterable<PageTranslationState>): Map<number, PageTranslationData> {
	const pages = new Map<number, PageTranslationData>();
	for (const state of states) {
		const translations = displayTranslations(state);
		if (translations.size) pages.set(state.pageIndex, { blocks: state.blocks, translations });
	}
	return pages;
}

/**
 * The paper with its translated pages, as the plugin exports it: translations
 * drawn where the original was; a block that cannot fit keeps the original.
 */
export async function exportTranslatedPdf(
	source: Uint8Array,
	states: Iterable<PageTranslationState>,
	fontURL = 'fonts/NotoSansSC-PM.ttf'
): Promise<{ bytes: Uint8Array; pages: number; kept: number }> {
	const pages = exportPages(states);
	if (!pages.size) throw new Error('NOTHING_TRANSLATED');
	setFontSource(fontURL);
	const built = await buildTranslatedPdf(source, pages, { dual: false });
	return { bytes: built.monoBytes, pages: pages.size, kept: built.keptOriginal };
}

/**
 * iOS library: what journals print above a title — the kind of article, not its name. The same expression
 * stands in ios/PaperMirror/PaperMeta.swift (for titles kept earlier); iosReaderActions60 compares the two.
 */
// dprint-ignore
const SECTION_LABEL = /^((open access|original|regular|full length|invited|clinical|brief|short|rapid|mini|special|scientific|technical|research|review|case|systematic) )*(articles?|papers?|research|investigations?|contributions?|communications?|reports?|reviews?|letters?|notes?|series|work|study|editorial|commentary|perspectives?|viewpoint|open access|letter to the editor|论著|综述|原著|临床研究|临床论著|病例报告)( open access)?$/;

export function isSectionLabel(raw: string): boolean {
	return SECTION_LABEL.test(raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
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

/** M5b: a title worth showing: not empty, not a file name or a word processor's placeholder, not the kind of article. */
export function meaningfulTitle(raw: string): string {
	const t = withoutLabel(raw.replace(/\s+/g, ' ').trim());
	if (t.length < 8 || t.length > 300 || isSectionLabel(t)) return '';
	if (/^(untitled|microsoft word|title|document|pdf|layout \d)/i.test(t) || /\.(docx?|pdf|tex|dvi|indd|qxd)$/i.test(t) || /^[\w.-]+$/.test(t)) {
		return '';
	}
	return t;
}

/** The paper's title for the library: its metadata title when it reads like one, else the first title block on page 1 that does. */
export function paperTitle(metadata: string, firstPage: { type: string; sourceText: string }[]): string {
	return meaningfulTitle(metadata) || firstPage.filter(b => b.type === 'title').map(b => meaningfulTitle(b.sourceText)).find(Boolean) || '';
}
