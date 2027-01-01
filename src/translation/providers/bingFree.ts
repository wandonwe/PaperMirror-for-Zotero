/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 * Ported from old-immersive-translate (https://github.com/immersive-translate/old-immersive-translate) and changed since. */
/**
 * Free Bing (Microsoft) Translator engine (no API key), ported from
 * old-immersive-translate's bingService:
 *   1. GET https://www.bing.com/translator → parse IG / data-iid /
 *      params_RichTranslateHelper = [key, "token", …]  (session, cached ~8 h)
 *   2. POST https://www.bing.com/ttranslatev3?isVertical=1&IG=<IG>&IID=<IID>
 *      body: &fromLang=<sl>&text=<text>&to=<tl>&token=<token>&key=<key>
 *      → [ { translations: [{ text }], detectedLanguage: { language } } ]
 *
 * One text per request (the endpoint caps around 1000 chars); long blocks are
 * split at sentence boundaries and re-joined. Reachable from mainland China.
 */

import type { ProviderSettings, TranslationRequest, TranslationResponse, ValidationResult } from 'trace-pdf/types/models';
import { EngineError } from 'trace-pdf/types/models';
import * as logger from 'trace-pdf/host/logger';
import {
	escapeHTML,
	mapBingLang,
	parseBingTranslatorPage,
	splitLongText,
	joinTranslatedParts,
	resolveBingApiBase,
	runPool,
	unescapeHTML,
	type BingSession
} from './freeEngineUtils';
import { requestJSON, requestText, requestTextWithURL } from 'trace-pdf/translate/providers/httpClient';
import type { TranslateOptions, TranslationProvider } from 'trace-pdf/translate/providers/types';
import { getString } from '../../utils/l10n';

const MODULE = 'bingFree';
const PAGE_URL = 'https://www.bing.com/translator';
const API_BASE = 'https://www.bing.com';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const REQUEST_CHAR_LIMIT = 900;
/**
 * 打包分隔符与上限 (2.12.2)。
 *
 * ## 为什么要打包
 *
 * 真机实测,bing-free 与 google-free 同为免费机器翻译,吞吐却差一个数量级,
 * 两次独立会话一致:
 *
 *   2.12.0   google-free 6435 / bing-free 238 字符每秒 → **27 倍**
 *   2.12.1   google-free 8795 / bing-free 351 字符每秒 → **25 倍**
 *
 * **2.12.5 更正**: 下面这句"差别不在端点快慢"是**错的**,真机数据已推翻。
 * 2.12.4 的逐请求计时显示,同样大小的载荷(712 vs 716 字符)bing 要 3310 ms、
 * google 只要 166 ms;google 的耗时几乎与内容量无关(5 字符 97 ms,5390 字符
 * 301 ms),bing 则每次往返本身就要约 3 秒。**端点就是慢 20 倍。**
 *
 * 分组本身按设计在工作(2.12.4 真机 p26: 34 个片段 → 9 组,与离线预测的 73%
 * 吻合),但把往返从 34 次降到 9 次,乘上 3 秒的单次延迟仍是 21.8 秒。
 * 所以打包是对的、也该留着,只是它**治不好这一项**:吞吐从 238 涨到 286
 * 字符/秒,跨会话看基本在噪声里。真正起作用的是加权分页 —— bing 的权重已被
 * 实测压到 0.5,它本来就只分到很少的页。
 *
 * 下面这段是 2.12.2 当时的推断,保留以存档,但结论以上面为准:
 * 差别不在端点快慢(单请求中位 2798 ms vs 281 ms),在请求条数:
 *
 *   google-free  有 `batchPieces()`,多个片段打包进一个请求(上限 1600 字符)
 *                —— 一页约 **2 个**请求;
 *   bing-free    先按空行切段、每段再按 900 字符切片,**每片一个 HTTP 往返**
 *                —— 一页 20 个短段就是 **20 个**往返。`runPool(tasks, 3)`
 *                三并发 → 约 7 轮 × 400 ms ≈ 2.8 秒,与实测中位吻合。
 *
 * ## 为什么以前没打包
 *
 * 主路 `translateViaScrape` 的端点(`/ttranslatev3`)是 form-urlencoded 的
 * **单条** `&text=`,不像 Edge 通道(`translateViaEdge`)收数组。能收数组的那条
 * 是 5 分钟熔断后的兜底,不是常态路径。
 *
 * ## 怎么安全地打包
 *
 * 端点保留输入里的换行,响应是**一个字符串**。所以把多个片段用 `\n` 连起来
 * 发一次,再按 `\n` 拆回。这件事本身是脆的 —— 引擎可能吞掉、合并或多吐换行。
 * 所以它是**自验证**的:拆出来的条数与送进去的对不上,就把这一组退回逐条翻译。
 * 最坏情况多一次往返,最好情况省掉十几次;**任何情况下都不会把译文错位**。
 *
 * 只打包**不含换行**的片段(按空行切段之后,段内仍可能有软换行)——
 * 这样 `\n` 一定是我们自己加的,拆分无歧义。含换行的片段照旧单独发,
 * 送出去的文本与 2.12.1 逐字节相同。
 *
 * ## 实际省了多少(2.12.1 语料,62 页,离线重放分组算法)
 *
 *   分组前 1738 个请求 → 分组后 431 个,**减少 75.2%**,平均每组 4.03 个片段;
 *   每页中位数 **19.5 → 7.0**。三并发下约 7 轮变约 2.3 轮。
 *
 * 这是往返次数的账,不是 27 倍的账 —— 单次请求的服务端延迟一点没动,
 * 别把这条当成"追平 google-free"。
 *
 * ## 上限为什么仍是 900
 *
 * 与 `REQUEST_CHAR_LIMIT` 取同一个数,是因为 900 字符的请求**今天就在跑**
 * (切片上限就是它),打包后送出的单条不会比现在已经成功的更长。往上调需要
 * 先测出端点真实上限,没测之前不调 —— 不把一个没验证过的预算当万能参数。
 */
const GROUP_CHAR_LIMIT = 900;
const GROUP_SEPARATOR = '\n';

/**
 * Primary flow since the bing.com page scrape broke: the Edge browser's own
 * translator auth. GET /translate/auth hands back a JWT (plain text, ~10 min
 * validity, no key, reachable from mainland China), which authorises the
 * standard Cognitive Services translate API. This is the flow current
 * immersive-translate uses; the page-scrape below stays as the fallback.
 */
const EDGE_AUTH_URL = 'https://edge.microsoft.com/translate/auth';
/**
 * Microsoft's endpoints bot-check unfamiliar clients: the Zotero user agent
 * gets an HTML challenge page with HTTP 200 where a browser gets JSON.
 * Privileged XHR is allowed to set User-Agent, so every request to a
 * Microsoft host introduces itself as Edge.
 */
const EDGE_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const EDGE_API_URL = 'https://api-edge.cognitive.microsofttranslator.com/translate?api-version=3.0&includeSentenceLength=true';
const EDGE_TOKEN_TTL_MS = 8 * 60 * 1000;

/**
 * 用户是否配置了「真正的」自定义 Base URL (审核 P1-3)。
 *
 * 判据必须与 resolveBingApiBase 完全一致,否则两处会漂移:空串、解析失败、
 * 以及 bing.com/*.bing.com 都不算覆盖(那只是把默认值写了出来,仍走官方通道)。
 * 只有指向第三方主机时才算 —— 那种情况下回退到硬编码的微软端点会违背用户
 * 把流量收进自有代理的意图。
 */
export function hasCustomBingBase(userBaseURL: string | undefined): boolean {
	const cleaned = (userBaseURL ?? '').trim().replace(/\/+$/, '');
	if (!cleaned) {
		return false;
	}
	try {
		const host = new URL(cleaned).hostname.toLowerCase();
		return !(host === 'bing.com' || host.endsWith('.bing.com'));
	}
	catch {
		// fail-closed (2.0.10, 审核 P3): 非空但解析失败 = 用户想覆盖但写错了
		// (漏 scheme 等)。按「未覆盖」处理会让 Edge 兜底照样把原文发去微软
		// 官方端点 —— 判定必须与 resolveBingApiBase 一致: 算自定义覆盖,
		// 禁用 Edge 兜底,报错让用户看见。
		return true;
	}
}

let edgeToken: string | null = null;
let edgeTokenAt = 0;
let edgeTokenPromise: Promise<string> | null = null;
/** Set after the edge flow fails hard, so we stop paying its latency. */
let edgeDisabledUntil = 0;
/** The last Edge failure — reported even while the channel is skipped, so a
 *  single test-connection screenshot always tells the whole story. */
let lastEdgeError: string | null = null;

/**
 * 共享 in-flight promise 与调用方信号解耦 (2.0.6, 审核 P3): 认证/会话这类
 * 共享请求此前把**第一个到达者**的 AbortSignal 绑进了底层请求 —— 第一个
 * 标签页取消(关页/翻页)会把同刻等待的所有其他标签页一起打断
 * (CANCELLED 串扰)。现在共享请求自身只受 timeoutMs 约束;每个调用者用
 * 自己的 signal 与共享 promise 赛跑: 自己取消只影响自己,共享结果继续
 * 供别人使用。
 */
/**
 * 双通道组合错误的分类继承 (2.0.8, 审核 P2-12) — pure, unit-tested。
 * 最终错误继承主通道 (scrape) 的 code/httpStatus/retryAfterMs/retryable,
 * 双通道摘要只进 message;主通道错误不是 EngineError 时退回
 * BAD_RESPONSE{retryable:true}(旧行为)。
 */
export function combineChannelError(scrapeErr: EngineError | null, message: string): EngineError {
	if (scrapeErr) {
		const err = new EngineError(scrapeErr.code, message, { httpStatus: scrapeErr.httpStatus, retryable: scrapeErr.retryable });
		const retryAfter = (scrapeErr as EngineError & { retryAfterMs?: number }).retryAfterMs;
		if (retryAfter !== undefined) {
			(err as EngineError & { retryAfterMs?: number }).retryAfterMs = retryAfter;
		}
		return err;
	}
	return new EngineError('BAD_RESPONSE', message, { retryable: true });
}

/** 没有 Retry-After 时 Bing 限流的默认退避 —— 有界,不是无限重试。 */
export const BING_RATE_LIMIT_BACKOFF_MS = 2000;

/**
 * Bing 的限流信号做成 RATE_LIMITED (3.1.9, 修「限流盲区」): 抓取通道被限流时**不是**
 * HTTP 429,而是 200 里带 `{statusCode: 429}`,或者一个静默的空 200。此前两者都被包成
 * BAD_RESPONSE{retryable:true},laneFeedback 收不到 'rate',车道限流失明,按 400ms
 * 快速重试继续锤;只有把它们标成 RATE_LIMITED + retryAfterMs,调度器才会给这条
 * 车道降并发、按退避等待。
 */
export function bingRateLimited(message: string, retryAfterMs = BING_RATE_LIMIT_BACKOFF_MS): EngineError {
	const err = new EngineError('RATE_LIMITED', message, { httpStatus: 429, retryable: true });
	(err as EngineError & { retryAfterMs?: number }).retryAfterMs = retryAfterMs;
	return err;
}

export function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) {
		return promise;
	}
	if (signal.aborted) {
		return Promise.reject(new EngineError('CANCELLED', 'Cancelled.'));
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = (): void => reject(new EngineError('CANCELLED', 'Cancelled.'));
		signal.addEventListener('abort', onAbort, { once: true } as AddEventListenerOptions);
		promise.then((v) => {
			signal.removeEventListener('abort', onAbort);
			resolve(v);
		}, (e) => {
			signal.removeEventListener('abort', onAbort);
			reject(e);
		});
	});
}

async function getEdgeToken(timeoutMs: number, signal?: AbortSignal, force = false): Promise<string> {
	if (!force && edgeToken && Date.now() - edgeTokenAt < EDGE_TOKEN_TTL_MS) {
		return edgeToken;
	}
	if (!edgeTokenPromise) {
		// 不带调用方 signal (P3): 见 raceSignal 注释。
		edgeTokenPromise = requestText(EDGE_AUTH_URL, { timeoutMs, headers: { 'User-Agent': EDGE_UA, Accept: '*/*' } }).catch((e) => {
			// 404 here means the ANONYMOUS AUTH ENDPOINT is gone, not that
			// some model does not exist — mapHTTPError's generic 404 text
			// ("model not found") was actively misleading in this spot.
			if (e instanceof EngineError && e.httpStatus === 404) {
				throw new EngineError('BAD_RESPONSE', getString('papermirror-error-edge-auth'), { httpStatus: 404, retryable: true });
			}
			throw e;
		}).then((text) => {
			const token = text.trim();
			if (token.split('.').length !== 3) {
				throw new EngineError('BAD_RESPONSE', 'Edge auth did not return a JWT.', { retryable: true });
			}
			edgeToken = token;
			edgeTokenAt = Date.now();
			return token;
		}).finally(() => {
			edgeTokenPromise = null;
		});
	}
	return raceSignal(edgeTokenPromise, signal);
}

async function translateViaEdge(
	texts: string[],
	sl: string,
	tl: string,
	settings: ProviderSettings,
	signal: AbortSignal | undefined,
	allowRetry = true
): Promise<string[]> {
	const token = await getEdgeToken(settings.timeoutMs, signal);
	const from = sl === 'auto-detect' ? '' : `&from=${encodeURIComponent(sl)}`;
	const url = `${EDGE_API_URL}${from}&to=${encodeURIComponent(tl)}`;
	let json: unknown;
	try {
		({ json } = await requestJSON(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'User-Agent': EDGE_UA, Authorization: `Bearer ${token}` },
			body: texts.map(text => ({ Text: text })),
			timeoutMs: settings.timeoutMs,
			signal
		}));
	}
	catch (e) {
		if (allowRetry && e instanceof EngineError && (e.httpStatus === 401 || e.httpStatus === 403)) {
			await getEdgeToken(settings.timeoutMs, signal, true);
			return translateViaEdge(texts, sl, tl, settings, signal, false);
		}
		throw e;
	}
	if (!Array.isArray(json)) {
		throw new EngineError('BAD_RESPONSE', 'Unexpected Edge translator response shape.', { retryable: true });
	}
	return json.map((entry) => {
		const text = (entry as BingApiResult)?.translations?.[0]?.text;
		if (typeof text !== 'string') {
			throw new EngineError('BAD_RESPONSE', 'Edge translator entry missing text.', { retryable: true });
		}
		return text;
	});
}

let cachedSession: BingSession | null = null;
/** Origin the session page ACTUALLY came from after redirects. In mainland
 *  China www.bing.com 302s to cn.bing.com, and the scraped IG/IID/token are
 *  only valid against that same host — posting them back to www.bing.com is
 *  a guaranteed 400, which is exactly how the engine looked "broken". */
let cachedOrigin = API_BASE;
let cachedAt = 0;
let sessionPromise: Promise<BingSession> | null = null;
/** Bing's own client suffixes the IID with a per-session request counter. */
let iidCounter = 0;

/** Preferred page host; rotated when one host answers with silent-empty 200s. */
let pageHost = PAGE_URL;

function rotateHost(): void {
	pageHost = pageHost.includes('cn.bing.com') ? 'https://www.bing.com/translator' : 'https://cn.bing.com/translator';
	iidCounter = 0;
}

async function fetchSession(timeoutMs: number, signal?: AbortSignal): Promise<BingSession> {
	const { text: html, finalURL } = await requestTextWithURL(pageHost, {
		timeoutMs,
		signal,
		headers: { 'User-Agent': EDGE_UA, Accept: 'text/html,application/xhtml+xml' }
	});
	const session = parseBingTranslatorPage(html);
	if (!session) {
		throw new EngineError('BAD_RESPONSE', 'Could not obtain a Bing Translator session (page layout changed?).', { retryable: true });
	}
	try {
		cachedOrigin = new URL(finalURL).origin;
	}
	catch {
		cachedOrigin = API_BASE;
	}
	return session;
}

async function getSession(timeoutMs: number, signal?: AbortSignal, forceRefresh = false): Promise<BingSession> {
	if (!forceRefresh && cachedSession && Date.now() - cachedAt < SESSION_TTL_MS) {
		return cachedSession;
	}
	if (!sessionPromise) {
		// 不带调用方 signal (P3): 共享请求只受 timeoutMs 约束,见 raceSignal。
		sessionPromise = fetchSession(timeoutMs, undefined).then((session) => {
			cachedSession = session;
			cachedAt = Date.now();
			return session;
		}).finally(() => {
			sessionPromise = null;
		});
	}
	return raceSignal(sessionPromise, signal);
}

interface BingApiResult {
	translations?: { text?: string }[];
	detectedLanguage?: { language?: string };
}

async function translateOne(
	text: string,
	sl: string,
	tl: string,
	settings: ProviderSettings,
	signal: AbortSignal | undefined,
	allowRetry = true
): Promise<string> {
	// The Bing web channel is the one that currently works — it goes FIRST.
	// Edge anonymous auth (observed returning 404) is the fallback, behind a
	// 5-minute breaker so a dead endpoint costs one probe, not one per block.
	let scrapeError: string | null = null;
	let scrapeErrObj: EngineError | null = null;
	// 组合错误保留底层分类 (2.0.8, 审核 P2-12): 此前双通道摘要被统一包成
	// BAD_RESPONSE{retryable:true} —— 抓取通道真实的 429 (RATE_LIMITED +
	// retryAfterMs)、TIMEOUT、NETWORK 全部被洗掉: laneFeedback 收不到
	// 'rate'/'timeout',bing-free 车道的自适应限流失明;429 走 400ms 快速
	// 重试而非 Retry-After 路径,真实限流下继续锤打;TIMEOUT「只试一次」
	// 的止损也被绕过。现在最终错误继承主通道 (scrape) 的 code/httpStatus/
	// retryAfterMs/retryable,双通道摘要只进 message。
	const combined = (message: string): EngineError => combineChannelError(scrapeErrObj, message);
	try {
		return await translateViaScrape(text, sl, tl, settings, signal, allowRetry);
	}
	catch (e) {
		if (e instanceof EngineError && e.code === 'CANCELLED') {
			throw e;
		}
		scrapeErrObj = e instanceof EngineError ? e : null;
		scrapeError = e instanceof Error ? e.message : String(e);
		logger.debug(MODULE, 'Bing web channel failed; trying Edge auth fallback', e);
	}
	let edgeNote: string;
	// 用户自定义了 Base URL 时,禁用 Edge 兜底 (审核 P1-3)。
	// translateViaScrape 尊重 settings.apiBaseURL,但 translateViaEdge 的两个
	// 端点是硬编码常量(edge.microsoft.com / api-edge.cognitive.microsofttranslator.com),
	// 完全不读 apiBaseURL。bing-free 又是默认引擎 —— 机构用户把 Base URL 指向
	// 内网代理正是为了让论文不出网,代理返回一次 502 就会让同一段原文被 POST
	// 到微软端点,且 UI 上毫无提示。宁可报错让用户看见,也不能静默出网。
	if (hasCustomBingBase(settings.apiBaseURL)) {
		throw combined(getString('papermirror-error-bing-custom-base', { error: scrapeError }));
	}
	if (Date.now() >= edgeDisabledUntil) {
		try {
			const [translated] = await translateViaEdge([text], sl, tl, settings, signal);
			lastEdgeError = null;
			return translated!;
		}
		catch (e) {
			if (e instanceof EngineError && e.code === 'CANCELLED') {
				throw e;
			}
			lastEdgeError = e instanceof Error ? e.message : String(e);
			edgeNote = lastEdgeError;
			edgeDisabledUntil = Date.now() + 5 * 60 * 1000;
		}
	}
	else {
		edgeNote = lastEdgeError ? getString('papermirror-error-edge-breaker-last', { error: lastEdgeError }) : getString('papermirror-error-edge-breaker');
	}
	throw combined(getString('papermirror-error-bing-both', { error: scrapeError, edge: edgeNote }));
}

async function translateViaScrape(
	text: string,
	sl: string,
	tl: string,
	settings: ProviderSettings,
	signal: AbortSignal | undefined,
	allowRetry = true
): Promise<string> {
	const session = await getSession(settings.timeoutMs, signal);
	// Same-origin with wherever the session was ISSUED (www vs cn), or the
	// token is rejected. A bing.com Base URL in settings is the auto-filled
	// default, not a real override — resolveBingApiBase ignores it.
	const base = resolveBingApiBase(settings.apiBaseURL, cachedOrigin);
	const iid = `${session.iid}.${++iidCounter}`;
	const url = `${base}/ttranslatev3?isVertical=1&IG=${encodeURIComponent(session.ig)}&IID=${encodeURIComponent(iid)}`;
	const rawBody = `&fromLang=${encodeURIComponent(sl)}`
		+ `&text=${encodeURIComponent(escapeHTML(text))}`
		+ `&to=${encodeURIComponent(tl)}`
		+ `&token=${encodeURIComponent(session.token)}`
		+ `&key=${encodeURIComponent(session.key)}`;
	let json: unknown;
	try {
		({ json } = await requestJSON(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': EDGE_UA, Accept: '*/*', Referer: `${base}/translator` },
			rawBody,
			timeoutMs: settings.timeoutMs,
			signal
		}));
	}
	catch (e) {
		// Expired session → refresh once and retry
		if (allowRetry && e instanceof EngineError && (e.httpStatus === 400 || e.httpStatus === 401 || e.httpStatus === 403 || e.code === 'BAD_RESPONSE')) {
			// A silent-empty 200 is Bing rate-limiting/flagging THIS host for
			// this client; the sibling host (www ↔ cn) often still answers.
			if (/empty body/i.test(e.message)) {
				logger.debug(MODULE, 'Bing answered empty; rotating host and retrying');
				rotateHost();
			}
			else {
				logger.debug(MODULE, 'Bing session may have expired; refreshing');
			}
			await getSession(settings.timeoutMs, signal, true);
			return translateViaScrape(text, sl, tl, settings, signal, false);
		}
		// 换过主机再来一次仍是空 200 → 这是限流,不是坏响应 (3.1.9)。
		if (e instanceof EngineError && e.code === 'BAD_RESPONSE' && /empty body/i.test(e.message)) {
			throw bingRateLimited(getString('papermirror-error-bing-empty', { error: e.message }));
		}
		throw e;
	}
	// A token failure returns { statusCode: 400 } instead of an array
	const statusCode = (json as { statusCode?: number })?.statusCode;
	if (typeof statusCode === 'number' && statusCode >= 400) {
		// 200 里带 {statusCode: 429} 就是 Bing 的限流 (3.1.9):不刷会话、不快速重试,
		// 直接以 RATE_LIMITED 交给调度器退避。
		if (statusCode === 429) {
			throw bingRateLimited('Bing returned statusCode 429 (rate limited).');
		}
		if (allowRetry) {
			await getSession(settings.timeoutMs, signal, true);
			return translateViaScrape(text, sl, tl, settings, signal, false);
		}
		throw new EngineError('BAD_RESPONSE', `Bing returned status ${statusCode}.`, { retryable: true });
	}
	const first = Array.isArray(json) ? (json[0] as BingApiResult | undefined) : undefined;
	const translated = first?.translations?.[0]?.text;
	if (typeof translated !== 'string') {
		throw new EngineError('BAD_RESPONSE', 'Unexpected Bing response shape.');
	}
	return unescapeHTML(translated);
}

/**
 * 把片段下标按字符预算分组 (2.12.2)。只合并**不含换行**的片段 ——
 * 含换行的单独成组,送出去的文本与打包前逐字节相同。
 */
export function groupTasks(tasks: { text: string }[]): number[][] {
	const groups: number[][] = [];
	let current: number[] = [];
	let size = 0;
	const flush = (): void => {
		if (current.length) {
			groups.push(current);
			current = [];
			size = 0;
		}
	};
	tasks.forEach((task, index) => {
		if (task.text.includes('\n')) {
			flush();
			groups.push([index]);
			return;
		}
		// +1 是分隔符自己占的位置。
		const cost = task.text.length + (current.length ? GROUP_SEPARATOR.length : 0);
		if (current.length && size + cost > GROUP_CHAR_LIMIT) {
			flush();
		}
		current.push(index);
		size += cost;
	});
	flush();
	return groups;
}

/**
 * 把打包译文拆回 N 条 (2.12.2)。**条数对不上就返回 null** —— 调用方据此退回
 * 逐条翻译。单独成函数是为了让这条自验证能脱离 HTTP 被直接测到。
 */
export function splitGroupResult(joined: string, expected: number): string[] | null {
	const parts = joined.split(GROUP_SEPARATOR);
	return parts.length === expected ? parts : null;
}

/**
 * 一组片段一次请求,再按分隔符拆回 (2.12.2)。
 *
 * **自验证**:拆出来的条数与送进去的对不上,就退回逐条翻译。引擎吞换行、
 * 合并换行、或多吐一个换行 —— 任何一种都会被这一条接住,代价是这一组多一次
 * 往返,而不是把整组译文错位到别的段落上。错位比慢严重得多。
 */
async function translateGroup(texts: string[], sl: string, tl: string, settings: ProviderSettings, signal: AbortSignal | undefined): Promise<string[]> {
	if (texts.length === 1) {
		return [await translateOne(texts[0]!, sl, tl, settings, signal)];
	}
	const joined = await translateOne(texts.join(GROUP_SEPARATOR), sl, tl, settings, signal);
	const parts = splitGroupResult(joined, texts.length);
	if (parts) {
		return parts;
	}
	logger.debug(MODULE, `grouped translate did not split back into ${texts.length} part(s); falling back to one-by-one`);
	const out: string[] = [];
	for (const text of texts) {
		if (signal?.aborted) {
			throw new EngineError('CANCELLED', 'Cancelled.');
		}
		out.push(await translateOne(text, sl, tl, settings, signal));
	}
	return out;
}

export const bingFreeProvider: TranslationProvider = {
	id: 'bing-free',
	displayName: 'Microsoft Translator',
	defaultBaseURL: API_BASE,
	defaultModel: '',
	requiresApiKey: false,

	async validateConfiguration(settings: ProviderSettings): Promise<ValidationResult> {
		try {
			const started = Date.now();
			const text = await translateOne('Hello world', 'en', 'zh-Hans', settings, undefined);
			return { ok: text.length > 0, httpStatus: 200, modelAvailable: true, elapsedMs: Date.now() - started };
		}
		catch (e) {
			const err = e instanceof EngineError ? e : new EngineError('UNKNOWN', String(e));
			return { ok: false, message: `${err.code}: ${err.message}`, httpStatus: err.httpStatus };
		}
	},

	async translate(request: TranslationRequest, settings: ProviderSettings, options: TranslateOptions): Promise<TranslationResponse> {
		const sl = mapBingLang(request.sourceLanguage || 'auto');
		const tl = mapBingLang(request.targetLanguage);
		const translations: { id: string; translatedText: string }[] = [];
		// Flatten every block's paragraphs and length-capped parts into one
		// task list, run it through a small parallel pool, then reassemble.
		// Serial awaiting was the whole slowness: ~20 round trips per page,
		// one after another.
		interface Task {
			block: number;
			paragraph: number;
			part: number;
			text: string;
		}
		const tasks: Task[] = [];
		const shape: number[][] = [];
		request.blocks.forEach((block, blockIndex) => {
			const paragraphs = block.text.split(/\n{2,}/);
			shape.push(paragraphs.map(() => 0));
			paragraphs.forEach((paragraph, paragraphIndex) => {
				const parts = splitLongText(paragraph, REQUEST_CHAR_LIMIT);
				shape[blockIndex]![paragraphIndex] = parts.length;
				parts.forEach((part, partIndex) => {
					tasks.push({ block: blockIndex, paragraph: paragraphIndex, part: partIndex, text: part });
				});
			});
		});
		// 2.12.2: 把连续的短片段打包成一个请求(见 GROUP_SEPARATOR 上方的证据)。
		// 分组只看字符预算与"片段里没有换行",不跨块/不改顺序 —— 拆回来之后
		// 仍按 taskIndex 归位,下游一个字都不用改。
		const groups = groupTasks(tasks);
		const perGroup = await runPool(groups, 3, async (group) => {
			if (options.signal?.aborted) {
				throw new EngineError('CANCELLED', 'Cancelled.');
			}
			return translateGroup(group.map(i => tasks[i]!.text), sl, tl, settings, options.signal);
		});
		const translated = new Array<string>(tasks.length);
		groups.forEach((group, groupIndex) => {
			group.forEach((taskIndex, slot) => {
				translated[taskIndex] = perGroup[groupIndex]![slot]!;
			});
		});
		request.blocks.forEach((block, blockIndex) => {
			const paragraphs: string[][] = shape[blockIndex]!.map(count => new Array<string>(count));
			tasks.forEach((task, taskIndex) => {
				if (task.block === blockIndex) {
					paragraphs[task.paragraph]![task.part] = translated[taskIndex]!;
				}
			});
			translations.push({
				id: block.id,
				// P3 (2.0.10): CJK 目标语言空串拼接,切点不再留句中空格。
				translatedText: paragraphs.map(parts => joinTranslatedParts(parts, tl).trim()).filter(Boolean).join('\n\n').trim()
			});
		});
		return { translations };
	}
};
