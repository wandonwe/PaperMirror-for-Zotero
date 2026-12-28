import '../../src/platform';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasCustomBingBase } from '../../src/translation/providers/bingFree';
import { resolveBingApiBase } from '../../src/translation/providers/freeEngineUtils';

/**
 * P1-3 (2.0.1): translateViaScrape 尊重 settings.apiBaseURL,但 translateViaEdge
 * 的端点是硬编码的微软主机,完全不读它。bing-free 又是默认引擎 —— 机构用户把
 * Base URL 指向内网代理正是为了让论文不出网,代理一次 502 就会让原文被 POST
 * 到 api-edge.cognitive.microsofttranslator.com,且 UI 毫无提示。
 * 现在:配置了自定义 Base URL 时禁用 Edge 兜底,改为报错让用户看见。
 */

test('自定义第三方 Base URL 被识别为覆盖', () => {
	assert.equal(hasCustomBingBase('https://mt.corp.internal'), true);
	assert.equal(hasCustomBingBase('https://mt.corp.internal/'), true);
	assert.equal(hasCustomBingBase('http://192.168.1.10:8080'), true);
});

test('空值 / bing.com 不算覆盖;解析失败 fail-closed 算覆盖 (P3, 2.0.10)', () => {
	assert.equal(hasCustomBingBase(undefined), false);
	assert.equal(hasCustomBingBase(''), false);
	assert.equal(hasCustomBingBase('   '), false);
	assert.equal(hasCustomBingBase('https://www.bing.com'), false);
	assert.equal(hasCustomBingBase('https://cn.bing.com/'), false);
	assert.equal(hasCustomBingBase('https://bing.com'), false);
	// 2.0.10: 非空但解析失败(漏 scheme 的内网代理)= 用户想覆盖但写错了 ——
	// 按「未覆盖」处理会静默出网微软,必须 fail-closed。
	assert.equal(hasCustomBingBase('not a url'), true);
});

test('判据与 resolveBingApiBase 严格一致(防两处漂移)', () => {
	const origin = 'https://www.bing.com';
	const cases = [
		'',
		'   ',
		'https://www.bing.com',
		'https://cn.bing.com/',
		'https://bing.com',
		'not a url',
		'https://mt.corp.internal',
		'http://192.168.1.10:8080/'
	];
	for (const c of cases) {
		const resolved = resolveBingApiBase(c, origin);
		const isOverride = resolved !== origin.replace(/\/+$/, '');
		assert.equal(hasCustomBingBase(c), isOverride, `"${c}": hasCustomBingBase 与 resolveBingApiBase 的判定必须一致`);
	}
});

// ---- 3.1.9: Bing 的限流信号做成 RATE_LIMITED ------------------------------------
//
// Bing 抓取通道被限流时不是 HTTP 429,而是 200 里带 {statusCode: 429},或一个静默的空 200;
// 此前两者都是 BAD_RESPONSE,车道限流失明,按 400ms 快速重试继续锤。
test('3.1.9:bingRateLimited 是 RATE_LIMITED + 429 + 有界 retryAfterMs', async () => {
	const { bingRateLimited, BING_RATE_LIMIT_BACKOFF_MS } = await import('../../src/translation/providers/bingFree');
	const err = bingRateLimited('x');
	assert.equal(err.code, 'RATE_LIMITED');
	assert.equal(err.httpStatus, 429);
	assert.equal(err.retryable, true);
	assert.equal((err as { retryAfterMs?: number }).retryAfterMs, BING_RATE_LIMIT_BACKOFF_MS);
	assert.ok(BING_RATE_LIMIT_BACKOFF_MS >= 1000 && BING_RATE_LIMIT_BACKOFF_MS <= 10000, '退避有界:不是无限重试,也不是无限等待');
});

test('3.1.9:抓取通道里 statusCode 429 与二次空 200 都走 RATE_LIMITED,不再刷会话快速重试 (5.2 行为测试)', async () => {
	const { bingFreeProvider } = await import('../../src/translation/providers/bingFree');
	// 合成的译者页: 只含解析会话所需的字段。
	const PAGE = '<script>IG:"ABCDEF1234567890";</script><div data-iid="translator.5024.1"></div>'
		+ '<script>var params_RichTranslateHelper = [1721400000000,"qWeRtY123_-tokenvalue",3600000,true];</script>';
	let reply: () => { status: number; text: string } = () => ({ status: 200, text: '[]' });
	let pages = 0, posts = 0;
	(globalThis as Record<string, unknown>).Zotero = {
		HTTP: {
			request: async (method: string, url: string) => {
				if (method === 'GET') {
					pages++;
					return { status: 200, responseText: PAGE, response: null, responseURL: url };
				}
				if (/ttranslatev3/.test(url)) {
					posts++;
					const r = reply();
					return { status: r.status, responseText: r.text, response: null };
				}
				throw new Error(`unexpected ${method} ${url}`);
			}
		}
	};
	// 自定义 Base URL: Edge 兜底被跳过,最终错误只反映抓取通道 (审核 P1-3)。
	const settings = { providerId: 'bing-free', apiBaseURL: 'https://proxy.example.org', apiKey: '', model: '', timeoutMs: 2000 } as never;
	const request = {
		sourceLanguage: 'en',
		targetLanguage: 'zh-CN',
		documentTitle: '',
		previousContext: '',
		glossary: [],
		blocks: [{ id: 'b0', type: 'paragraph' as const, text: 'A synthetic sentence.' }]
	} as never;
	const rateLimited = (e: unknown) =>
		(e as { code?: string; httpStatus?: number }).code === 'RATE_LIMITED' && (e as { httpStatus?: number }).httpStatus === 429;
	try {
		reply = () => ({ status: 200, text: '{"statusCode":429}' });
		const pagesBefore = pages;
		await assert.rejects(bingFreeProvider.translate(request, settings, {}), rateLimited);
		assert.equal(posts, 1, '200 里带 statusCode 429: 不刷会话、不快速重试');
		assert.ok(pages - pagesBefore <= 1, '至多取一次会话(首次),绝不为限流再刷');
		posts = 0;
		reply = () => ({ status: 200, text: '' });
		await assert.rejects(bingFreeProvider.translate(request, settings, {}), rateLimited);
		assert.equal(posts, 2, '空 200: 换主机重试一次;仍是空 → 限流,不再继续锤');
	}
	finally {
		delete (globalThis as Record<string, unknown>).Zotero;
	}
});
