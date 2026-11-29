import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentIssue, keepsLiterals, missingNumbers } from '../../src/translation/contentPreservation';
import { TranslationManager, looksTranslated, type TranslationDeps } from '../../src/translation/translationManager';
import type { SourceBlock, TranslationRequest } from '../../src/types/models';

// Synthetic sentences; no paper text.
const SRC = 'Mortality was not reduced in the treated group (12.4% vs 15.0%), and 230 patients were lost to follow-up.';
const FULL = '治疗组的死亡率并未降低(12.4% vs 15.0%),且有230名患者失访。';

function deps(
	blocks: SourceBlock[],
	translate: (req: TranslationRequest, block: TranslationRequest['blocks'][number]) => string | undefined,
	target = 'zh-CN'
): TranslationDeps {
	return {
		extractPage: async () => blocks,
		readCache: async () => null,
		writeCache: async () => true,
		translateRequest: async req => ({ translations: req.blocks.map(b => ({ id: b.id, translatedText: translate(req, b) ?? b.text })) }),
		getLanguages: () => ({ source: 'en', target }),
		getDocumentTitle: () => '',
		getGlossary: () => [],
		useContext: () => false,
		pageCount: () => 1
	};
}

test('contentIssue: a lost number or negation is caught; formatting and extra numbers are not', () => {
	assert.equal(contentIssue(SRC, FULL, 'zh-CN'), null);
	assert.equal(contentIssue(SRC, '治疗组的死亡率并未降低(12.4% vs 15.0%),且有患者失访。', 'zh-CN'), 'numbers-missing');
	assert.equal(contentIssue(SRC, '治疗组的死亡率降低(12.4% vs 15.0%),230名患者失访。', 'zh-CN'), 'negation-lost');
	assert.equal(contentIssue(SRC, '治疗组的死亡率并未降低(12.4% vs 16.0%),230名患者失访。', 'zh-CN'), 'numbers-missing', 'a changed value is a missing one');
	// Extra numbers are fine: months and multiples become digits in Chinese.
	assert.equal(contentIssue('Published in August 2026, a twofold rise.', '2026年8月发表,升高2倍。', 'zh-CN'), null);
	// Thousands grouping, superscripts and small integers written out.
	assert.deepEqual(missingNumbers('Of 90 553 patients, 8,532 were analysed.', '在90553名患者中,分析了8532例。'), []);
	assert.deepEqual(missingNumbers('Table 2 300 patients', '表2 中的300名患者'), []);
	assert.deepEqual(missingNumbers('BMI ≥30 kg/m2', 'BMI ≥30 kg/m²'), []);
	assert.deepEqual(missingNumbers('Two-sided tests; 2 readers; 2-sided P', '双侧检验;两名读者;双侧P'), []);
	assert.deepEqual(missingNumbers('a threshold of 0.80', '阈值为0。80'), ['0.80'], 'a decimal broken by a full stop is lost');
	// Negation in Chinese takes many forms.
	for (const zh of ['未见差异', '无显著差异', '并非如此', '是否有效', '不仅如此']) {
		assert.equal(contentIssue('There was no difference, not only here.', zh, 'zh-CN'), null, zh);
	}
	// Negation is only judged for a Chinese target.
	assert.equal(contentIssue('It was not reduced.', 'Es wurde reduziert.', 'de'), null);
});

test('keepsLiterals: protected literals must survive, up to whitespace', () => {
	assert.equal(keepsLiterals(['P < 0.05', '[4]'], '差异显著(P<0.05)[4]。'), true);
	assert.equal(keepsLiterals(['P < 0.05', '[4]'], '差异显著[4]。'), false);
	assert.equal(keepsLiterals(['⟦b⟧'], '任意'), true, 'style markers are not content');
});

test('English target: Chinese sent back unchanged is not a translation (审核 C-P2-2)', () => {
	const zh = '本研究纳入了两百名患者,并比较了两种成像方法的诊断准确性。';
	assert.equal(looksTranslated(zh, zh, 'en'), false);
	assert.equal(looksTranslated(zh, '本研究纳入了两百名患者,并比较了两种成像方法的 accuracy.', 'en'), false, 'still mostly Chinese');
	assert.equal(looksTranslated(zh, 'The study enrolled 200 patients and compared the diagnostic accuracy of two imaging methods.', 'en'), true);
	assert.equal(looksTranslated('张伟', 'Zhang Wei', 'en'), true);
	assert.equal(looksTranslated('CT 与 MRI', 'CT and MRI', 'en'), true);
});

test('compressBlocks rejects a shorter text that drops a number, a negation, or is English (审核 C-P1-1)', async () => {
	const blocks: SourceBlock[] = [{ id: 'b', pageIndex: 0, order: 0, type: 'paragraph', sourceText: SRC }];
	let reply = FULL;
	const m = new TranslationManager(deps(blocks, () => reply), { onPageUpdate: () => {} }, { prefetch: false, delayFn: async () => {} });
	try {
		await m.ensurePage(0, 10);
		assert.equal(m.getPageState(0)!.translations.get('b'), FULL);
		for (const shorter of [
			'治疗组死亡率并未降低(12.4% vs 15.0%),多人失访。', // 230 dropped
			'治疗组死亡率降低(12.4% vs 15.0%),230人失访。', // "not" dropped
			'Mortality not reduced (12.4% vs 15.0%); 230 lost.' // English
		]) {
			reply = shorter;
			assert.equal((await m.compressBlocks(0, [{ id: 'b', maxChars: 20 }])).size, 0, shorter);
			assert.equal(m.getPageState(0)!.translations.get('b'), FULL);
		}
		reply = '治疗组死亡率未降(12.4% vs 15.0%),230人失访。';
		assert.equal((await m.compressBlocks(0, [{ id: 'b', maxChars: 30 }])).get('b'), reply, 'a faithful shorter text is still accepted');
	}
	finally {
		m.dispose();
	}
});

test('unmasked plain recovery must keep the masked statistics (审核 C-P1-2)', async () => {
	const STAT = 'The difference between the groups remained significant after adjustment (P < 0.05) in the final model [4].';
	const blocks: SourceBlock[] = [
		{ id: 'good', pageIndex: 0, order: 0, type: 'paragraph', sourceText: 'This neighbouring paragraph translates fine on the first attempt.' },
		{ id: 's', pageIndex: 0, order: 1, type: 'paragraph', sourceText: STAT }
	];
	let bareSeen = 0;
	const run = async (bareReply: string): Promise<string | undefined> => {
		const m = new TranslationManager(
			deps(blocks, (req, b) => {
				if (b.id === 'good') return '邻居段落的完整中文译文内容示例。';
				if (req.plain && !/⟦PM\d+⟧/.test(b.text)) {
					bareSeen++;
					return bareReply;
				}
				// Masked rounds: good Chinese that loses its placeholders.
				return '校正后各组之间的差异在最终模型中仍然显著。';
			}),
			{ onPageUpdate: () => {} },
			{ prefetch: false, delayFn: async () => {} }
		);
		try {
			await m.ensurePage(0, 10);
			return m.getPageState(0)!.translations.get('s');
		}
		finally {
			m.dispose();
		}
	};
	assert.equal(await run('校正后各组之间的差异在最终模型中仍然显著 [4]。'), undefined, 'P < 0.05 dropped');
	assert.ok(bareSeen >= 1, 'the unmasked retry was sent');
	assert.equal(await run('校正后各组之间的差异在最终模型中仍然显著(P < 0.01)[4]。'), undefined, 'P value changed');
	assert.equal(await run('校正后各组之间的差异在最终模型中仍然显著(P<0.05)[4]。'), '校正后各组之间的差异在最终模型中仍然显著(P<0.05)[4]。');
});

test('a layout-compressed text is display-only: page state, page cache and segment store keep the full text (5.2 ②)', async () => {
	const { displayTranslations } = await import('../../src/translation/translationManager');
	const blocks: SourceBlock[] = [{ id: 'b', pageIndex: 0, order: 0, type: 'paragraph', sourceText: SRC }];
	const SHORT = '治疗组死亡率未降(12.4% vs 15.0%),230人失访。';
	let reply = FULL;
	const cacheWrites: string[] = [], segmentWrites: { hash: string; text: string }[] = [];
	const d = deps(blocks, () => reply);
	d.writeCache = async (_p, _blocks, rows) => {
		cacheWrites.push(...rows.map(r => r.translatedText));
		return true;
	};
	d.writeSegments = async (_p, rows) => {
		segmentWrites.push(...rows.map(r => ({ hash: r.hash, text: r.translatedText })));
	};
	const m = new TranslationManager(d, { onPageUpdate: () => {} }, { prefetch: false, delayFn: async () => {} });
	try {
		await m.ensurePage(0, 10);
		await (m as unknown as { flushPendingWrites(): Promise<void> }).flushPendingWrites();
		reply = SHORT;
		assert.equal((await m.compressBlocks(0, [{ id: 'b', maxChars: 30 }])).get('b'), SHORT, 'returned for the live page');
		await (m as unknown as { flushPendingWrites(): Promise<void> }).flushPendingWrites();
		const state = m.getPageState(0)!;
		assert.equal(state.translations.get('b'), FULL, 'article flow, export and copy keep the full text');
		assert.equal(displayTranslations(state).get('b'), SHORT, 'the in-place view shows the shorter text');
		assert.ok(!cacheWrites.includes(SHORT), 'the page cache never holds the compressed text');
		assert.ok(!segmentWrites.some(w => w.text === SHORT && !w.hash.startsWith('cmp1:')), "nor does the block's own segment row");
		assert.equal(segmentWrites.filter(w => w.text === SHORT).length, 1, 'only its separate display-variant row (5.2, 用户选 B)');
		// A later full translation of the block supersedes the compressed one.
		state.translations.set('b', FULL + '另');
		assert.equal(displayTranslations(state).get('b'), FULL + '另');
	}
	finally {
		m.dispose();
	}
});
