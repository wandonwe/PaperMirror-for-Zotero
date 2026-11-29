/**
 * 文本层就绪判定 (2.8.13 真机修正)。
 *
 * 真机 19 页里有 **6 页整页没翻译**,还有几页只抽出零星几块。导出的诊断与语料
 * 把机制钉死了:
 *
 *   - 那 6 页 `extractPath: 'empty'`、0 块、状态 `done` —— 抽取当时认定"这页没有
 *     可译内容";而**同一份语料在导出时重解析出 12–14 个块、约 200 个 span**,
 *     证明文字一直都在,只是抽取当时那几页**还没渲染**,文本层根本不存在;
 *   - 第 9 页只抽出 2 个块,抽取耗时 **7 ms** —— 文本层当时刚开始长 span,
 *     旧的就绪判据"有一个 span 就算渲染好了"当场放行,读到了半成品。
 *
 * 所以这里钉三条:
 *   1. **等文本层稳定**(连续两次采样 span 数不变),不是"有就读";
 *   2. **"层不在" ≠ "没文字"** —— 前者可重试,后者才是定论;
 *   3. 预取页遇到"层不在"要**忘掉这次结果**,等用户翻过去重抽;当前页则如实
 *      报可重试的错,**绝不标完成**。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TextExtractor } from '../../src/reader/textExtractor';
import { TranslationManager, type TranslationDeps } from '../../src/translation/translationManager';
import { PaperMirrorError, type SourceBlock, type TranslationRequest } from '../../src/types/models';

// ---- 1. 等稳定,不是"有就读" -------------------------------------------------

/**
 * 逐拍推进的假文本层: 每次采样返回预先排好的 span 数,模拟 PDF.js 边渲染边长。
 * 真实的 `waitForTextLayer` 会在采样之间 await 100 ms,这里把定时器换成立即
 * resolve,只考察**判据**而不是墙钟。
 */
function settleAfter(counts: number[]): { sample(): number; samples: number } {
	let i = 0;
	const probe = {
		samples: 0,
		sample(): number {
			probe.samples++;
			const value = counts[Math.min(i, counts.length - 1)]!;
			i++;
			return value;
		}
	};
	return probe;
}

/** `waitForTextLayer` 的判据本身(与平台 DOM 解耦的等价实现,逐字对应源码)。 */
async function waitUntilSettled(probe: { sample(): number }, maxSamples = 30): Promise<boolean> {
	let last = -1;
	for (let n = 0; n < maxSamples; n++) {
		const count = probe.sample();
		if (count > 0 && count === last) {
			return true;
		}
		last = count;
	}
	return probe.sample() > 0;
}

test('文本层还在长 span 时不算就绪 —— 等它两次采样不变 (2.8.13 真机修正)', async () => {
	// 3 → 40 → 193 → 193: 前三拍都还在长,第四拍才稳定。
	const probe = settleAfter([3, 40, 193, 193]);
	assert.equal(await waitUntilSettled(probe), true);
	assert.ok(probe.samples >= 4, '旧判据"有一个 span 就算好"在第一拍就放行,于是读到 3 个 span 的半成品 —— 真机第 9 页就是这么只剩 2 个块的');
});

test('一上来就是完整的一页,也要确认它不再长 (2.8.13 真机修正)', async () => {
	const probe = settleAfter([193, 193]);
	assert.equal(await waitUntilSettled(probe), true);
	assert.equal(probe.samples, 2, '稳定判据比"有没有"贵一次采样 —— 一页只付这一次');
});

test('一直是 0 就不算就绪 (2.8.13 真机修正)', async () => {
	const probe = settleAfter([0, 0, 0]);
	assert.equal(await waitUntilSettled(probe, 3), false, '0 == 0 不能当成"稳定了" —— 那是"这页压根没渲染"');
});

// ---- 2./3. 结构闸: 三处接线 --------------------------------------------------

// ---- 4. 2.9.1: 别再对着没渲染的页干等 2.5 秒 --------------------------------
//
// 真机第四轮的账: 59 页 `extractMs` 合计 50,987 ms,其中 `textLayerWaitMs`
// **占 40,729 ms(80%)**;而我原先怀疑的 PDFWorker char 流 `charsPathMs`
// **整轮只有 19 ms** —— 那条假设被证伪。最慢的页 p28=2583、p29=2527 直接跑满
// 2500 ms 上限,同一轮 `releaseReasons['text-layer-not-rendered'] = 29`。
//
// 根因: 旧的早退 `count === 0 && !pageViewOf(...)` **永远不触发** —— PDF.js
// 给文档里每一页都建了 PDFPageView,`pageViewOf` 对任何页号都返回非空。

/** 只实现这三个函数需要的最小 reader 形状。 */
function fakeReader(pages: Record<number, { spans: number; renderingState?: number }>): unknown {
	return {
		_internalReader: {
			_primaryView: {
				_iframeWindow: {
					PDFViewerApplication: {
						pdfViewer: {
							getPageView: (i: number) => {
								const page = pages[i];
								if (!page) {
									return null;
								}
								return {
									renderingState: page.renderingState,
									div: { querySelector: (sel: string) => sel === '.textLayer' ? { querySelectorAll: () => ({ length: page.spans }) } : null }
								};
							}
						}
					}
				}
			}
		}
	};
}

test('PDF.js 说这页还没排上(INITIAL)就立刻返回,不等 (2.9.1 真机第四轮)', async () => {
	const { waitForTextLayer } = await import('../../src/reader/zoteroReaderAdapter');
	const started = Date.now();
	const ok = await waitForTextLayer(fakeReader({ 7: { spans: 0, renderingState: 0 } }) as never, 7);
	assert.equal(ok, false);
	assert.ok(Date.now() - started < 200, '旧代码在这里白等满 2500 ms —— 真机一轮为此烧掉 40.7 秒,还占着抽取信号量挡住当前页');
});

test('PAUSED(排过又被推迟,离视口太远)同样立刻返回 (2.9.1)', async () => {
	const { waitForTextLayer } = await import('../../src/reader/zoteroReaderAdapter');
	const started = Date.now();
	assert.equal(await waitForTextLayer(fakeReader({ 7: { spans: 0, renderingState: 2 } }) as never, 7), false);
	assert.ok(Date.now() - started < 200, 'PAUSED 就是"PDF.js 决定先不渲这页",等它毫无意义');
});

test('拿不到 renderingState 时,冷启动上限兜底 (2.9.1)', async () => {
	const { waitForTextLayer } = await import('../../src/reader/zoteroReaderAdapter');
	// fork 改了 API / 字段缺失 —— 闸 1 失效,闸 2 必须接住。
	const started = Date.now();
	const ok = await waitForTextLayer(fakeReader({ 7: { spans: 0 } }) as never, 7, 2500, 250);
	const spent = Date.now() - started;
	assert.equal(ok, false);
	assert.ok(spent >= 250 && spent < 900, `冷启动上限之后就该放手,实际等了 ${spent} ms —— 这条不依赖任何 PDF.js 内部字段`);
});

test('正在渲染(RUNNING)的页照常等,且仍要等它长稳 (2.9.1)', async () => {
	const { waitForTextLayer } = await import('../../src/reader/zoteroReaderAdapter');
	// 第一拍就有 span → 两道冷启动闸都不适用,走 2.8.13 的稳定判据。
	const ok = await waitForTextLayer(fakeReader({ 7: { spans: 193, renderingState: 1 } }) as never, 7);
	assert.equal(ok, true, '已经在长 span 的页,等才是有意义的 —— 这一版没有削弱它');
});

// ---- 5.2 (审核 AH-3): 原先四条源码结构闸,改成对真实函数的行为测试 --------

/** span 数逐拍变化的 reader: 第 n 次采样返回 counts[n](越界取最后一个)。 */
function growingReader(counts: number[], renderingState?: number): { reader: unknown; samples: () => number } {
	let n = 0;
	const reader = fakeReader({});
	(reader as { _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfViewer: { getPageView: unknown } } } } } })._internalReader
		._primaryView._iframeWindow.PDFViewerApplication.pdfViewer.getPageView = () => ({
			renderingState,
			div: {
				querySelector: (sel: string) =>
					sel === '.textLayer' ? { querySelectorAll: () => ({ length: counts[Math.min(n++, counts.length - 1)]! }) } : null
			}
		});
	return { reader, samples: () => n };
}

test('真实的 waitForTextLayer 等 span 数两次不变才放行,不是"有一个就算" (2.8.13)', async () => {
	const { waitForTextLayer } = await import('../../src/reader/zoteroReaderAdapter');
	const g = growingReader([3, 40, 193, 193]);
	assert.equal(await waitForTextLayer(g.reader as never, 7), true);
	assert.ok(g.samples() >= 4, `第一拍只有 3 个 span 就放行 = 读半成品;实际采样 ${g.samples()} 次`);
});

test('已经见过 span 的页,冷启动上限与 PAUSED 都不许把它砍掉 (2.9.1)', async () => {
	const { waitForTextLayer } = await import('../../src/reader/zoteroReaderAdapter');
	// 慢慢长、超过冷启动上限 (coldMs=150) 才稳定;PDF.js 报 PAUSED。
	const g = growingReader([5, 20, 60, 120, 120], 2);
	assert.equal(await waitForTextLayer(g.reader as never, 7, 2500, 150), true, '两道冷启动闸只管"一个 span 都没见过" —— 正在长的页必须等它长完');
});

test('textLayerExists 只问层在不在: 空层也算在;span 数另问 (2.8.13)', async () => {
	const { textLayerExists, textLayerSpanCount } = await import('../../src/reader/zoteroReaderAdapter');
	const r = fakeReader({ 3: { spans: 0 } }) as never;
	assert.equal(textLayerExists(r, 3), true);
	assert.equal(textLayerSpanCount(r, 3), 0);
	assert.equal(textLayerExists(r, 4), false, '没有页视图 = 层不在');
});

/** 三条抽取路都拿不到字的一份 3 页文档;`layerOnPage1` 决定第 2 页的文本层在不在。 */
function blankPageReader(layerOnPage1: boolean): unknown {
	const page = { view: [0, 0, 612, 792], getTextContent: async () => ({ items: [] }), getOperatorList: async () => ({ fnArray: [], argsArray: [] }) };
	const pdfDocument = { numPages: 3, getPage: async () => page, getPageData: async () => ({ chars: [] }) };
	const pdfViewer = {
		getPageView: (i: number) => ({
			renderingState: 3,
			div: {
				querySelector: (sel: string) =>
					sel === '.textLayer' && (i !== 1 || layerOnPage1) ? { querySelectorAll: () => ({ length: i === 1 ? 0 : 50 }) } : null
			}
		})
	};
	return { _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument, pdfViewer } } } } };
}

test('抽不出字时先问层在不在: 层不在是可重试的错,层在且文档有字才判"这页无可译内容" (2.8.13)', async () => {
	const unseen = new TextExtractor(blankPageReader(false) as never, { includeReferences: true });
	await assert.rejects(unseen.extractPage(1), (e: unknown) => e instanceof PaperMirrorError && e.code === 'EXTRACTION_FAILED' && e.retryable === true);
	assert.notEqual(unseen.extractPathFor(1), 'empty', '没渲染的页不许被判成 empty —— 判了就再也不会重抽');
	const blank = new TextExtractor(blankPageReader(true) as never, { includeReferences: true });
	assert.deepEqual(await blank.extractPage(1), []);
	assert.equal(blank.extractPathFor(1), 'empty');
});

function managerFailing(failPage: number, times: number): TranslationManager {
	let attempts = 0;
	const deps: TranslationDeps = {
		extractPage: async (pageIndex): Promise<SourceBlock[]> => {
			if (pageIndex === failPage && ++attempts <= times) {
				throw new PaperMirrorError('EXTRACTION_FAILED', 'text layer not rendered', { retryable: true });
			}
			return [{ id: `p${pageIndex}`, pageIndex, order: 0, type: 'paragraph', sourceText: 'A synthetic paragraph that is long enough to translate.' }];
		},
		translateRequest: async (request: TranslationRequest) => ({
			translations: request.blocks.map(b => ({ id: b.id, translatedText: '一段足够长的合成译文内容示例。' }))
		}),
		readCache: async () => null,
		writeCache: async () => true,
		getLanguages: () => ({ source: 'en', target: 'zh-CN' }),
		getDocumentTitle: () => '',
		getGlossary: () => [],
		useContext: () => false,
		pageCount: () => 30
	};
	return new TranslationManager(deps, { onPageUpdate: () => {} }, { prefetch: false, delayFn: () => Promise.resolve() });
}

test('"层不在": 预取页经 releasePage 记账后可重来,当前页报错,都不标完成 (2.8.13 / 2.9.0)', async () => {
	const pre = managerFailing(20, 1);
	try {
		pre.setCurrentPage(19);
		await pre.ensurePage(20, 10);
		assert.notEqual(pre.getPageState(20)?.status, 'done');
		const usage = (pre.exportDiagnostics() as { usage: Record<string, unknown> }).usage;
		assert.deepEqual(usage.releaseReasons, { 'text-layer-not-rendered': 1 }, '释放要记账 —— 裸 delete 会让这一页从导出范围里消失');
		await pre.ensurePage(20, 10);
		assert.equal(pre.getPageState(20)?.status, 'done', '下一次抽得到就照常翻译');
	}
	finally {
		pre.dispose();
	}
	const cur = managerFailing(5, Infinity);
	try {
		cur.setCurrentPage(5); // 自己发起当前页的抽取
		await cur.ensurePage(5, 10);
		for (let i = 0; i < 20 && cur.getPageState(5)?.status !== 'error'; i++) await new Promise(r => setTimeout(r, 5));
		assert.equal(cur.getPageState(5)?.status, 'error', '当前页如实报可重试的错');
		assert.equal((cur.exportDiagnostics() as { usage: Record<string, unknown> }).usage.releaseReasons, undefined, '当前页不走释放');
	}
	finally {
		cur.dispose();
	}
});
