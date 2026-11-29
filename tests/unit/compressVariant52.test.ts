/**
 * 5.2 (用户选 B): 版面压缩出来的短译文按块单独存一份,只给原位显示复用。
 *
 * 第一阶段 ② 让压缩稿不落盘,代价是每次重开都要重新请求压缩,仅本地模式下
 * 这些块退回原文 (真机 2775 p6)。现在短译文存在段落库里自己的键下
 * (`compressedVariantKey`): 重开时直接复用、不再请求;完整译文、导出、复制
 * 依旧只认块自己的键。合成句子,不含论文原文。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TranslationManager, displayTranslations, type TranslationDeps } from '../../src/translation/translationManager';
import type { SourceBlock, TranslationRequest } from '../../src/types/models';

const SRC = 'Mortality was not reduced in the treated group (12.4% vs 15.0%), and 230 patients were lost to follow-up.';
const FULL = '治疗组的死亡率并未降低(12.4% vs 15.0%),且有230名患者失访。';
const SHORT = '治疗组死亡率未降(12.4% vs 15.0%),230人失访。';

interface Harness {
	manager: TranslationManager;
	requests: TranslationRequest[];
	store: Map<string, string>;
	writes: { hash: string; translatedText: string }[];
	set reply(v: string);
	set provisional(v: boolean);
}

/** 一个块的页;`store` 在多个会话之间共用,模拟段落库。 */
function harness(store: Map<string, string>, full = FULL): Harness {
	const blocks: SourceBlock[] = [{ id: 'b', pageIndex: 0, order: 0, type: 'paragraph', sourceText: SRC }];
	const requests: TranslationRequest[] = [];
	const writes: { hash: string; translatedText: string }[] = [];
	let reply = full, provisional = false;
	const deps: TranslationDeps = {
		extractPage: async () => blocks,
		readCache: async () => null,
		writeCache: async () => true,
		readSegments: async (_p, hashes) => new Map(hashes.filter(h => store.has(h)).map(h => [h, store.get(h)!])),
		writeSegments: async (_p, rows) => {
			for (const r of rows) {
				writes.push(r);
				store.set(r.hash, r.translatedText);
			}
		},
		translateRequest: async req => {
			requests.push(req);
			return {
				translations: req.blocks.map(b => ({ id: b.id, translatedText: reply })),
				provisionalIds: provisional ? req.blocks.map(b => b.id) : undefined
			};
		},
		getLanguages: () => ({ source: 'en', target: 'zh-CN' }),
		getDocumentTitle: () => '',
		getGlossary: () => [],
		useContext: () => false,
		pageCount: () => 1
	};
	const manager = new TranslationManager(deps, { onPageUpdate: () => {} }, { prefetch: false, delayFn: async () => {} });
	return {
		manager,
		requests,
		store,
		writes,
		set reply(v: string) {
			reply = v;
		},
		set provisional(v: boolean) {
			provisional = v;
		}
	};
}

const compressRequests = (h: Harness) => h.requests.filter(r => r.blocks.some(b => b.charBudget !== undefined)).length;

async function firstSession(store: Map<string, string>): Promise<void> {
	const h = harness(store);
	try {
		await h.manager.ensurePage(0, 10);
		h.reply = SHORT;
		assert.equal((await h.manager.compressBlocks(0, [{ id: 'b', maxChars: 30 }])).get('b'), SHORT);
		assert.equal(compressRequests(h), 1);
	}
	finally {
		h.manager.dispose();
	}
}

test('重开页面: 之前接受过的短译文直接复用,不再请求;完整译文不受影响', async () => {
	const store = new Map<string, string>();
	await firstSession(store);
	const variantRows = [...store.entries()].filter(([k]) => k.startsWith('cmp1:'));
	assert.deepEqual(variantRows.map(([, v]) => v), [SHORT], '短译文存在自己的键下');
	assert.ok([...store.entries()].every(([k, v]) => k.startsWith('cmp1:') || v !== SHORT), '块自己的键仍是完整译文');

	const again = harness(store);
	try {
		await again.manager.ensurePage(0, 10);
		const before = again.requests.length;
		assert.equal((await again.manager.compressBlocks(0, [{ id: 'b', maxChars: 30 }])).get('b'), SHORT);
		assert.equal(again.requests.length, before, '第二次打开不为同一次压缩付费 —— 仅本地模式下也能显示');
		const state = again.manager.getPageState(0)!;
		assert.equal(state.translations.get('b'), FULL, '文章流、导出、复制仍拿完整译文');
		assert.equal(displayTranslations(state).get('b'), SHORT);
	}
	finally {
		again.manager.dispose();
	}
});

test('完整译文变了、或存的短译文过不了内容核对: 不复用;复用后仍放不下: 下一轮请求', async () => {
	const store = new Map<string, string>();
	await firstSession(store);

	// 只留短译文: 块自己的行删掉,这次会话就重新翻出一条不同的完整译文。
	const variantsOnly = new Map([...store].filter(([k]) => k.startsWith('cmp1:')));
	const changed = harness(variantsOnly, FULL.replace('失访', '未随访'));
	try {
		await changed.manager.ensurePage(0, 10);
		changed.reply = SHORT;
		await changed.manager.compressBlocks(0, [{ id: 'b', maxChars: 30 }]);
		assert.equal(compressRequests(changed), 1, '短译文绑在它所缩自的完整译文上');
	}
	finally {
		changed.manager.dispose();
	}

	const tighter = harness(store);
	try {
		await tighter.manager.ensurePage(0, 10);
		const SHORTER = '死亡率未降(12.4% vs 15.0%),230人失访。';
		tighter.reply = SHORTER;
		assert.equal((await tighter.manager.compressBlocks(0, [{ id: 'b', maxChars: 20 }])).get('b'), SHORT, '先试存着的');
		assert.equal(compressRequests(tighter), 0);
		// 版面仍放不下 → 下一轮: 存着的那条已在显示,不能再用一次,只能问模型。
		assert.equal((await tighter.manager.compressBlocks(0, [{ id: 'b', maxChars: 16 }])).get('b'), SHORTER);
		assert.equal(compressRequests(tighter), 1, '放不下就重新压缩,不会原地打转');
		assert.equal(tighter.store.get([...tighter.store.keys()].find(k => k.startsWith('cmp1:'))!), SHORTER, '更短的那条取代旧的');
	}
	finally {
		tighter.manager.dispose();
	}

	// 库里的短译文丢了数字 (例如旧版本写入的): 不显示,重新请求。
	for (const k of store.keys()) if (k.startsWith('cmp1:')) store.set(k, '治疗组死亡率未降,多人失访。');
	const corrupt = harness(store);
	try {
		await corrupt.manager.ensurePage(0, 10);
		corrupt.reply = SHORT;
		assert.equal((await corrupt.manager.compressBlocks(0, [{ id: 'b', maxChars: 30 }])).get('b'), SHORT);
		assert.equal(compressRequests(corrupt), 1, '读回的短译文与新结果过同一道内容核对');
	}
	finally {
		corrupt.manager.dispose();
	}
});

test('「清缓存重译全文」本会话不复用短译文;兜底引擎的临时结果只显示、不存', async () => {
	const store = new Map<string, string>();
	await firstSession(store);
	const fresh = harness(store);
	try {
		fresh.manager.requireFreshSegments();
		await fresh.manager.ensurePage(0, 10);
		fresh.reply = SHORT;
		await fresh.manager.compressBlocks(0, [{ id: 'b', maxChars: 30 }]);
		assert.equal(compressRequests(fresh), 1);
	}
	finally {
		fresh.manager.dispose();
	}

	const empty = new Map<string, string>();
	const prov = harness(empty);
	try {
		await prov.manager.ensurePage(0, 10);
		prov.reply = SHORT;
		prov.provisional = true;
		assert.equal((await prov.manager.compressBlocks(0, [{ id: 'b', maxChars: 30 }])).get('b'), SHORT, '照常显示');
		assert.ok(!prov.writes.some(w => w.hash.startsWith('cmp1:')), '临时结果不落盘');
	}
	finally {
		prov.manager.dispose();
	}
});
