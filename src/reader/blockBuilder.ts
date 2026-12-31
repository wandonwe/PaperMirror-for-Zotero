/**
 * The last resort of text extraction: blocks from a page's plain text, without coordinates. Pages with a text layer
 * are divided by the engine (structureSpanPage). Pure logic, no Zotero APIs.
 */

import type { SourceBlock } from 'trace-pdf/types/models';

export interface BuildResult {
	blocks: SourceBlock[];
	/** True if a References/参考文献 heading was seen on (or before) this page. */
	referencesStarted: boolean;
	/** Raw paragraph candidates before reference-filtering (for diagnostics). */
	totalParagraphs: number;
}

// 字间空格标题 (2.7.2, 审核 C-2): jacc2020-p15 "R E F E R E N C E S" 排成字距体,
// 原正则不认,整段三栏参考文献被当正文切碎翻译。
const REFERENCES_HEADINGS = /^(r\s*e\s*f\s*e\s*r\s*e\s*n\s*c\s*e\s*s|bibliography|literature\s+cited|参考文献|參考文獻|引用文献)\s*$/i;

const MIN_PARAGRAPH_CHARS = 2;

/**
 * Build blocks from plain page text (PDFWorker.getFullText), with no coordinates.
 */
export function buildBlocksFromPlainText(
	pageText: string,
	pageIndex: number,
	options?: { includeReferences?: boolean; referencesAlreadyStarted?: boolean }
): BuildResult {
	const rawParagraphs = pageText.split(/\n{2,}|\r\n\r\n/).flatMap(part => part.split(/\n(?=[A-Z0-9•一-鿿].{0,2})/)).map(s => s.replace(/\s+/g, ' ').trim())
		.filter(s => s.length >= MIN_PARAGRAPH_CHARS);

	let referencesStarted = !!options?.referencesAlreadyStarted;
	const blocks: SourceBlock[] = [];
	let order = 0;
	for (const text of rawParagraphs) {
		if (REFERENCES_HEADINGS.test(text)) {
			referencesStarted = true;
		}
		if (referencesStarted && !options?.includeReferences && !REFERENCES_HEADINGS.test(text)) {
			continue;
		}
		blocks.push({ id: `page-${pageIndex}-block-${order}`, pageIndex, order, type: 'unknown', sourceText: text, isReference: referencesStarted });
		order++;
	}
	return { blocks, referencesStarted, totalParagraphs: rawParagraphs.length };
}
