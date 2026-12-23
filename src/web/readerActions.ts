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

/** M5b: a title worth showing: not empty, not a file name or a word processor's placeholder. */
export function meaningfulTitle(raw: string): string {
	const t = raw.replace(/\s+/g, ' ').trim();
	if (t.length < 8 || t.length > 300) return '';
	if (/^(untitled|microsoft word|title|document|pdf|layout \d)/i.test(t) || /\.(docx?|pdf|tex|dvi|indd|qxd)$/i.test(t) || /^[\w.-]+$/.test(t)) {
		return '';
	}
	return t;
}
