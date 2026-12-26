/**
 * DuoLeaf 0.2: the sample paper's translations and explanations come with the app (demo.json, written by
 * scripts/ios/demo-paper.mjs), so it can be read in both languages without a service or a key. They are looked
 * up by the paragraph's own words; a paper that has none of them is not the sample.
 */
import { policyStampFor } from '../translation/promptPolicies';
import type { ExplanationSection } from '../translation/explainer';
import type { SourceBlock, TranslatedBlock } from '../types/models';

type Texts = Record<string, string>;
export interface DemoTexts {
	'zh-CN': Texts;
	'zh-TW': Texts;
	explain: Record<'zh-CN' | 'zh-TW', Record<string, ExplanationSection[]>>;
}

/** The sample's title as its PDF states it. */
export const DEMO_TITLE = 'Heart Rate and Image Quality in Coronary CT Angiography: A Sample Study With Invented Data';

const script = (target: string): 'zh-CN' | 'zh-TW' | null => /^zh-(?:tw|hk|hant)/i.test(target) ? 'zh-TW' : /^zh/i.test(target) ? 'zh-CN' : null;
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

export class DemoPaper {
	constructor(private readonly texts: DemoTexts) {}

	/** The sample's texts, if this is the sample. */
	static async of(title: string): Promise<DemoPaper | null> {
		if (title !== DEMO_TITLE) return null;
		try {
			return new DemoPaper(await (await fetch('demo.json')).json() as DemoTexts);
		}
		catch {
			return null;
		}
	}

	/** The page's translations, or null where one is missing or the target is not Chinese (a service is asked then). */
	page(blocks: readonly SourceBlock[], target: string): TranslatedBlock[] | null {
		const to = script(target);
		if (!to) return null;
		const out: TranslatedBlock[] = [];
		for (const block of blocks) {
			if (block.translationMode === 'preserve') continue;
			const translatedText = this.texts[to][plain(block.sourceText)];
			if (!translatedText) return null;
			out.push({ id: block.id, translatedText, policy: policyStampFor(block) });
		}
		return out.length ? out : null;
	}

	explain(text: string, target: string): ExplanationSection[] | null {
		const to = script(target);
		return to ? this.texts.explain[to][plain(text)] ?? null : null;
	}
}
