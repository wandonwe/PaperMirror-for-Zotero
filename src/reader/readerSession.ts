import { contextualSourceText } from '../translation/sourceContinuity';
import { ContinuationUnitStore } from '../translation/continuationUnitStore';
import { sourceBlockAtPoint } from './sourceBlockAtPoint';
import { idleProgressFor, rotatedTableNote } from '../ui/statusCapsule';
import { temporaryPageArchive, pageContentKey } from '../export/pageArchive';
import { showUnplacedTranslations } from '../ui/unplacedTranslations';
/**
 * Per-reader-tab session: split view + pane + extraction + translation +
 * sync + notes, with complete teardown.
 */

import * as cacheManager from '../cache/cacheManager';
import { hashSourceTexts, type CacheKeyParts, type SegmentContextParts } from '../cache/cacheSchema';
import { buildAttachmentSelectURI, explanationToPlainText, saveExplanationNote, saveTranslationNote } from '../notes/noteService';
import { getApiKey, providersWithSavedKeys } from '../security/credentialStore';
import { configuredProviderIds } from '../translation/providerAvailability';
import { registerUrlCredentials } from '../security/logSanitizer';
import { getProvider, listProviders } from '../translation/providers/registry';
import {
	buildPool,
	pickProviderForPage,
	routeProviderForPage,
	fastestProvider,
	rankProvidersForPage,
	poolLanePlan,
	prefetchWindowFor,
	normalizePerfMode,
	normalizeGlobalMax,
	DEFAULT_PERF_MODE,
	GLOBAL_MAX_DEFAULT,
	type ProviderCapability
} from '../translation/providerPool';
import { endpointHost, supportsCharBudget } from '../translation/providers/types';
import { canExplain, explainText, parseExplanationSections, type ExplanationSection } from '../translation/explainer';
import {
	TranslationManager,
	displayTranslations,
	type ManagerEvents,
	type PageTranslationState,
	type TranslateHooks,
	type TranslationDeps
} from '../translation/translationManager';
import { PROMPT_VERSION } from '../translation/promptBuilder';
import { PageLedger } from './pageLedger';
import { joinPlacementOutcome } from './diagnosticsJoin';
import { engineExportRow, type EngineExportRow } from '../export/endpointKind';
import type { DiagnosticsExportSource } from '../export/diagnosticsJsonl';
import type { CorpusExportSource, CorpusPageRecord, TranslationSource, TranslationMissing } from '../export/corpusJsonl';
import { checkStructure, changedExtractInputs } from '../export/structureMatch';
import { writeCorpusJsonl, type CorpusExportResult } from '../export/corpusJsonl';
import { writeDiagnosticsJsonl, ExportStageError } from '../export/diagnosticsJsonl';
import { exportFileName, type ExportKind } from '../export/exportNaming';
import { pluginVersion } from '../export/pluginVersion';
import {
	FileJsonlSink,
	pickSavePath,
	prepareTarget,
	ensureNoOverwrite,
	uniquePathIn,
	revealFile,
	stageLabel,
	pickerPath,
	MODE_SAVE,
	RETURN_OK,
	RETURN_REPLACE,
	type PickerHandle
} from '../export/fileSink';
import { parseGlossaryJSON, serializeGlossary, dedupeLearnedTerms } from '../translation/glossary';
import { parseProviderProfiles, effectiveProviderConfig } from '../translation/providerProfiles';
import type { GlossaryRule, ProviderSettings, SourceBlock, TranslatedBlock, TranslationRequest, TranslationResponse } from '../types/models';
import { PaperMirrorError } from '../types/models';
import { TranslationPane, type PageRenderResult, type PaneStrings } from '../ui/translationPane';
import { buildOriginalPage } from '../ui/translatedPageView';
import {
	buildStrictPage,
	revertStrictBlocks,
	settleStrictPage,
	shrinkStrictBlocks,
	expandStrictBlocks,
	applyCompressedStrict,
	planStrictRetry,
	strictPageStats,
	placementTally,
	auditStrictGeometry,
	strictItemIds,
	probeStrictPlacement,
	strictAbandonedBlocks,
	flashKeptIndicator,
	type UnfitBlock
} from '../ui/strictPageReplacement';
import { buildTranslatedPdf, type PageTranslationData } from '../pdfgen/translatedPdfBuilder';
import { getString } from '../utils/l10n';
import * as logger from '../utils/logger';
import { getPref, setPref, registerPrefObserver, unregisterPrefObserver } from '../utils/prefs';
import { defaultTargetFor, SourceLanguageLatch } from '../utils/languageDetector';
import { createSyncController, type SyncController } from './scrollSynchronizer';
import { PdfOverlay, type OverlayDisplayMode, type OverlayProgress } from './pdfOverlay';
import { taskPriority } from '../ui/statusCapsule';
import { createSplitView, type SplitViewHandles } from './splitView';
import { TextExtractor } from './textExtractor';
import * as adapter from './zoteroReaderAdapter';
import type { ReaderLike, PageRender } from './zoteroReaderAdapter';
import { LruCache } from '../util/lru';
import { watchAutoExplainSelection, type AutoExplanationWatcher } from './autoExplainSelection';
import { confirmDestructive } from '../utils/confirmDestructive';
import { IdentityWriteGate } from './identityWriteGate';
import {
	blockContinuityIdentity,
	configIdentityOf,
	pageCacheKeyParts,
	segmentContextParts,
	settingsIdentityHash,
	unitNamespace,
	type ConfigIdentity,
	type IdentityInput
} from './cacheIdentity';
import { assertProviderEndpointAllowed, providerEndpointAllowed, sendTranslationRequest, type TranslateRaw } from './requestExit';
import { providerDisplayName } from '../translation/providers/providerName';
import { userFailureMessage } from '../translation/failureMessage';
import { sliceEach, yieldToWindow } from '../ui/timeSlice';

const MODULE = 'readerSession';

/** 5.4: a clock that exists in every sandbox the session runs in. */
const nowMs = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();

/** 5.4: add a session step to the page's pass timings (numbers only; see pmPassTimes). */
function recordPass(element: HTMLElement, pass: string, since: number, n = 0, ms = nowMs() - since, at?: number): void {
	try {
		(element as HTMLElement & { pmRecordPass?: (pass: string, ms: number, n: number, at?: number) => void }).pmRecordPass?.(pass, ms, n, at);
	}
	catch { /* diagnostics only */ }
}

/**
 * 页底图缓存的像素预算 (2.5.3)。16M 像素 ≈ 64MB @4B/px —— 比原来「4 条 ×
 * 最坏 3.2M px」的 ~50MB 略高,但换来的是回看命中率:窄栏/中等缩放下一张
 * 底图往往只有 1–2M 像素,同样的内存能多存一倍以上的页。
 */
const BASE_BITMAP_PIXEL_BUDGET = 16_000_000;

/**
 * 立刻释放 canvas 的后备存储 —— 把宽高清零比等 GC 回收几十 MB 的位图靠谱。
 * 只对我们自己 rasterize 出来的独立底图调用;左视图的 live canvas 从不入缓存。
 */
function releaseCanvas(canvas: HTMLCanvasElement): void {
	try {
		canvas.width = 0;
		canvas.height = 0;
	}
	catch {
		// canvas 已被文档丢弃: 无所谓,GC 会收
	}
}
// 兜底轮询间隔 (2.2.9, 计划 第四批 item1 · PF-8): 页变化改为事件驱动
// (updateviewarea 每滚动帧触发 syncCurrentPage),轮询只兜事件失效的底
// (eventBus 不可得/事件被吞),350ms → 1500ms;窗口不可见时 tick 直接跳过。
const PAGE_POLL_MS = 1500;

/**
 * The three reader states behind the toolbar switcher
 * 「原文 | 覆盖翻译 | 左右对照」.
 *
 * All three share one session, so switching never discards translations or
 * re-hits the provider: 'original' just hides both surfaces, 'overlay' paints
 * on the page with the pane hidden, 'split' shows the pane.
 */
export type ViewMode = 'original' | 'overlay' | 'split';

function paneStrings(): PaneStrings {
	return {
		eyebrow: 'PAPERMIRROR',
		title: getString('papermirror-pane-title'),
		explain: getString('papermirror-explain'),
		explainSelection: getString('papermirror-explain-selection'),
		explainTip: getString('papermirror-explain-tip'),
		explainTitle: getString('papermirror-explain-title'),
		explainSubtitle: getString('papermirror-explain-subtitle'),
		explainCopy: getString('papermirror-explain-copy'),
		explainSave: getString('papermirror-explain-save'),
		syncScroll: getString('papermirror-prefs-syncscroll'),
		statusTranslating: getString('papermirror-status-translating-page'),
		statusDone: getString('papermirror-status-done-page'),
		statusCached: getString('papermirror-status-cached'),
		statusError: getString('papermirror-status-error'),
		noTextLayer: getString('papermirror-no-text-layer'),
		pagePrefix: getString('papermirror-page'),
		pageSuffix: getString('papermirror-page-suffix'),
		retranslate: getString('papermirror-retranslate'),
		saveNote: getString('papermirror-save-note'),
		settings: getString('papermirror-settings'),
		close: getString('papermirror-close'),
		swapSides: getString('papermirror-swap-sides'),
		pending: getString('papermirror-pending'),
		viewArticle: getString('papermirror-view-article'),
		viewPage: getString('papermirror-view-page'),
		privacyNotice: getString('papermirror-privacy-notice'),
		privacyAccept: getString('papermirror-privacy-accept'),
		// 2.10.0: 这几条原先是 translationPane.ts 里写死的简体中文,
		// en-US 与 zh-TW 用户同样看到简体。
		switchLanguage: getString('papermirror-switch-language'),
		switchProvider: getString('papermirror-switch-provider'),
		terms: getString('papermirror-terms'),
		termsTip: getString('papermirror-terms-tip'),
		more: getString('papermirror-more'),
		configureProvider: getString('papermirror-configure-provider'),
		configureProviderTip: getString('papermirror-configure-provider-tip')
	};
}

/** Human display name for a language code (for the header pill). */
function languageLabel(code: string): string {
	switch (code) {
		case 'en':
			return 'English';
		case 'zh':
		case 'zh-CN':
			return '简体中文';
		case 'zh-TW':
			return '繁體中文';
		case 'ja':
			return '日本語';
		case 'ko':
			return '한국어';
		case 'de':
			return 'Deutsch';
		case 'fr':
			return 'Français';
		case 'es':
			return 'Español';
		case 'ru':
			return 'Русский';
		case 'auto':
			return getString('papermirror-lang-auto');
		default:
			return code;
	}
}

/**
 * 用户不译词表 (首选项 noTranslateList,每行一条,# 开头为注释,≥2 字)。
 * 2.7.8 起三处共用: 提示词掩蔽、抽取期表格短格证据、严格排版期表格短格证据。
 */
function readNoTranslateList(): string[] {
	return String(getPref<string>('noTranslateList', '') ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => l.length >= 2 && !l.startsWith('#'));
}

export class ReaderSession {
	private reader: ReaderLike;
	private onClosed: () => void;
	private split: SplitViewHandles | null = null;
	private pane: TranslationPane | null = null;
	private extractor: TextExtractor;
	private manager: TranslationManager | null = null;
	private sync: SyncController | null = null;
	private overlay: PdfOverlay | null = null;
	private pollTimer: ReturnType<typeof setInterval> | null = null;
	private lastPageIndex = -1;
	private fileHash = '';
	private detectedSource: string | null = null;
	/** 5.2 (审核 D-04): the document's source language, kept once enough text was seen. */
	private readonly sourceLatch = new SourceLanguageLatch();
	/** 5.2 (审核 D-01): no saving between a settings-window change and the restart. */
	private readonly identityWriteGate = new IdentityWriteGate();
	private destroyed = false;
	private viewMode: ViewMode = 'split';
	private onViewModeChanged: ((mode: ViewMode) => void) | null = null;
	private disposePdfEvents: (() => void) | null = null;
	private disposePdfScrollIntent: (() => void) | null = null;
	/** 2.9.2: 只订阅 `textlayerrendered` —— 释放过的页在这一刻被捡回来。 */
	private disposeTextLayerEvents: (() => void) | null = null;
	/** visibilitychange 监听的解除器 (2.2.9, item1 不可见即停)。 */
	private disposeVisibility: (() => void) | null = null;
	/** 2.10.0: 主题变更订阅 —— 开着窗格切主题时窗格要跟着变。 */
	private disposeTheme: (() => void) | null = null;
	private pageRefreshTimer: ReturnType<typeof setTimeout> | null = null;
	/** 缓存身份 pref 观察者 (2.0.9, 审核 P2-4) 与其去抖定时器。 */
	private identityPrefObservers: (symbol | string)[] = [];
	private identityRestartTimer: ReturnType<typeof setTimeout> | null = null;
	/** 菜单驱动的 quiesce 正在 apply() 时置位,阻止观察者二次重启。 */
	private applyingConfigChange = false;
	/**
	 * quiesce 窗口封口 (2.0.10, 审核 P3): resetAllAndWait 等待期间轮询/滚动
	 * 仍可 setCurrentPage 入队**新**任务 —— apply() 随后改 pref,该任务的
	 * persistPartial 会按新身份落盘旧配置段落(P1-9 的侧门)。置位期间
	 * 会话侧的 setCurrentPage 转发一律 no-op,restart 完成后放行。
	 */
	private quiescing = false;
	/** Provider pool (primary first). Rebuilt when translation (re)starts. */
	private pool: string[] = [];
	/** 5.0: the single source of truth for per-page state (see pageLedger.ts). */
	private readonly ledger = new PageLedger<HTMLElement, UnfitBlock>();
	/** Real image rects per page (operator list), fetched once per document. */
	private imageRects = this.ledger.view<[number, number, number, number][] | null>('imageRects');
	/**
	 * 底图位图 LRU (2.2.5, 计划 第三批 item6 · PF-4): 缓存 renderPageBitmap 得到的
	 * 独立底图,键 = `${page}@${宽度桶}`。切换页/回看/在原宽度重渲染时命中即复用
	 * 底图,buildStrictPage 只重建遮罩+文本层,省掉最贵的 pdf.js 整页 rasterize。
	 * 底图只随 (页, 宽度) 变,与译文/配置无关 → 无需失效,仅靠容量淘汰与 dispose。
	 *
	 * 按像素计容 (2.5.3): 原来按**条数**取 4 —— 上限只能照最坏的一张定
	 * (整页 ~3.2M px ≈ 13MB × 4 ≈ 50MB),于是窄栏那种一张只有几十万像素的
	 * 情形也只敢存 4 张。往回翻超过 4 页必然落空,要整页重新 rasterize
	 * (getPage 轮询 5s + 渲染 12s 的预算),回看时先转一会儿圈才出译文。
	 * 现在预算 = 16M 像素(≈64MB @4B/px):最坏情形 5 张,常见的窄栏/中等
	 * 缩放下 7–10 张,内存上界反而比原来更可控。淘汰即把 canvas 尺寸清零,
	 * 不等 GC。
	 */
	/** 5.4 diagnostics: the last uncached base render (wall time and end), recorded with the next page shown. */
	private lastBitmapRender: { ms: number; at: number } | null = null;
	private baseBitmaps = new LruCache<PageRender>(
		BASE_BITMAP_PIXEL_BUDGET,
		(_key, render) => releaseCanvas(render.canvas),
		(render) => Math.max(1, render.canvas.width * render.canvas.height)
	);
	/** 讲解结果缓存 (2.3.5, item7 · API-8): 段落+引擎/模型/语言 → 解析节。 */
	private explainCache = new LruCache<ExplanationSection[]>(20);
	private disposeAutoExplain: AutoExplanationWatcher | null = null;
	private disposeOriginalDoubleClick: (() => void) | null = null;
	private autoExplainPrefObserver: symbol | string | null = null;
	private localOnlyPrefObserver: symbol | string | null = null;
	private explanationRequest: AbortController | null = null;
	private explanationIsAutomatic = false;
	/**
	 * Compress-and-retry rounds already spent, keyed by BLOCK id (max 2 each).
	 * Per-block, not per-page: two long paragraphs at the top of a page must not
	 * exhaust the budget for every long paragraph below them.
	 */
	private compressRounds = new Map<string, number>();
	/**
	 * Pages with a compress request currently in flight. A round is counted
	 * ONLY when a request is actually dispatched — settle can measure the same
	 * render several times (font readiness), and without this guard those
	 * repeat measures burned all the rounds on one render and long blocks
	 * reverted to English ("译文显示后又消失").
	 */
	// 5.0: compress in-flight / turned-away renders live in the page ledger's
	// state machine (beginCompress / deferRender / releaseCompress / endCompress).
	/**
	 * 被 compressPending 挡回的最近一次 settle (2.0.9, 审核 P2-10)。压缩请求
	 * 可飞 120s,期间页面因缩放/更新重渲染 —— 新渲染的 resolveStrictUnfit 被
	 * 入口闸挡回后此前**无人接力**: 不 shrink、不 revert、不 reportPlacement,
	 * 未适配块永远保持英文且不计 kept,胶囊停在「正在适配排版」。现在挡回时
	 * 记下待办,在飞压缩的 finally 里续跑(只保留最新一次;旧 token 由 live()
	 * 自然拦截)。
	 */
	/** 扫描/纯图页每页只提示一次。 */
	private scannedNoticeShown = this.ledger.flag('scannedNoticeShown');
	/** 排版失败提示每页只弹一次 (2.5.2) —— 这条路径现在会自动重试。 */
	private strictFailNoticeShown = this.ledger.flag('strictFailNoticeShown');
	/** 几何安全复核结果按页留档(进诊断导出;只计数,无文本)。 */
	private geometryAudits = this.ledger.view<import('../ui/strictPageReplacement').GeometryAuditResult>('geometryAudits');
	/** 每页最近一次 placement 统计 (2.0.10, 审核 P3): imageExcluded 等
	 *  「有意保留」类目此前不进任何诊断 —— 阈值收紧后该类目变大也无从发现。 */
	private placementStats = this.ledger.view<import('../ui/strictPageReplacement').StrictPageStats>('placementStats');
	/** 每页 placement 探针 (审核: 封面标题空洞定位): 每块的 base 位图/遮罩取样
	 *  (baseInk/maskOpaque),分辨「底图缺字」与「遮罩误盖」。只几何+布尔,无文本。 */
	private pageArchive = temporaryPageArchive();
	private continuationUnits = new ContinuationUnitStore();
	private placementKeys = this.ledger.view<string>('placementKeys');
	/** 5.4: the queued placement run per strict page element (see resolveStrictUnfit). */
	private readonly placementRuns = new WeakMap<HTMLElement, Promise<void>>();
	private placementProbe = this.ledger.view<import('../ui/strictPageReplacement').StrictProbeRow[]>('placementProbe');
	/** 放弃清单 (2.7.0, 审核 B-1): 页索引 → 放弃块 id + 原因枚举串,无文本。 */
	private abandonedBlocks = this.ledger.view<import('../ui/strictPageReplacement').AbandonedBlock[]>('abandonedBlocks');
	/**
	 * 导出中的逐页短时保护 (2.8.6, 导出方案 P1)。
	 *
	 * 导出器读某页之前把它放进来、读完立刻拿掉,`isPageInUse` 因而在这一瞬间
	 * 报"在用",2.8.3 的淘汰就不会正好在这时把它卸掉。**不是全局暂停淘汰** ——
	 * 那样长文档导出时内存会一路上涨,把第四批省下来的又吃回去。
	 */
	private exportPins = this.ledger.flag('exportPins');
	/**
	 * Per-page render generation. Bumped at the start of every renderDocPage;
	 * an async render (or its settle/compress callbacks) that discovers a newer
	 * generation for its page aborts instead of overwriting the live slot — no
	 * stale render can flash an old page in after a newer one has been shown.
	 */
	private renderToken = this.ledger.view<number>('renderToken');
	/**
	 * 刷新-driven engine rotation. With a provider pool active, hitting 刷新 on
	 * a page bumps its offset so the RE-translation is dealt to the NEXT
	 * engine in the pool — a page that came out poorly on one service gets a
	 * genuinely different translator, not the same one again.
	 */
	private pageProviderOffset = this.ledger.view<number>('pageProviderOffset');
	/** The single capsule's task queue (see setTask/renderTopTask). */
	private tasks = new Map<string, OverlayProgress>();
	private taskHideTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private topTaskId: string | null = null;
	/**
	 * The shared collapsed state of the single capsule. The SESSION owns it (not
	 * the two StatusCapsule instances), so collapsing in 覆盖原文 stays collapsed
	 * after switching to 对照翻译 and vice-versa. Mirrored onto both surfaces via
	 * syncCapsuleCollapsedState().
	 */
	private capsuleCollapsed = false;
	/** Pages that have been translated at least once — drives the idle glyph
	 * (✓ vs ↻ 刷新本页) so the resting capsule tells the truth per page. */
	private translatedPages = this.ledger.flag('translatedPages');
	/**
	 * The most recent page that settled with kept-original segments, and the
	 * strict-page element that holds its `[data-pm-unfit]` boxes. Drives
	 * 「查看保留原文」so the capsule action can scroll to and flash the exact
	 * segments that stayed in the source language.
	 */
	private lastPartial: { pageIndex: number; element: HTMLElement } | null = null;

	/** The engine responsible for a page, honouring the 刷新 rotation.
	 *  2.2.1 (计划 第三批 item1): 轮换取该页 HRW 降序榜的第 `offset` 名,而非
	 *  旧的 `pickProviderForPage(pool, pageIndex+offset)`——后者是为取模量身的
	 *  hack,一致性哈希下「页号+1」只是跳到另一个伪随机服务商、偶尔还转回原点。
	 *  按榜退让则确定:offset0=规范拥有者,offset1=次高分,依次熔断退让。 */
	private providerForPage(pageIndex: number): string {
		if (this.pool.length > 1) {
			const offset = this.pageProviderOffset.get(pageIndex) ?? 0;
			if (offset === 0) {
				// 2.12.0 按实测速度加权分页。真机实测同一篇文档里
				// google-free 约 6000 字符/秒、gemini 约 200 —— 等额分页会让
				// 慢的那家连着吃掉一整段连续阅读。权重来自**本会话自己的测量**
				// (只计成功请求),样本不足时全是 1,行为与 2.11.2 完全一致。
				//
				// 只在 offset === 0 时加权:offset 非零意味着熔断/手动轮换正在
				// 让这一页退让,那时要的是"下一名"这个确定的序,不是重新按权重挑。
				// 5.0: 当前页给最快的引擎,临近页避开慢引擎(routeProviderForPage)。
				return routeProviderForPage(this.pool, pageIndex, this.manager?.currentPageIndex() ?? pageIndex, this.manager?.providerThroughput() ?? {});
			}
			const rank = rankProvidersForPage(this.pool, pageIndex);
			return rank[offset % rank.length]!;
		}
		return getPref<string>('provider', 'bing-free');
	}

	/**
	 * 缓存身份用的**规范**引擎 (2.0.5, 审核 P2-16): 不含 pageProviderOffset。
	 * offset 是会话内瞬态路由(熔断换引擎、手动刷新轮换),重启即清零 ——
	 * 让它进缓存键曾造成: 熔断切到 B 后同一页 readCache 用 A 键、writeCache
	 * 用 B 键,写进去的译文下次打开(offset 归零 → A 键)永远读不回来,
	 * 页面缓存必然失效。缓存身份只随**持久配置**(provider 首选项、池成员)
	 * 变化: 同一页的读写键从此恒等,跨会话也稳定。混合来源的译文(切换前
	 * A 译了一半)存在该页的规范键下 —— 缓存返回的正是用户当时看到的内容。
	 */
	private canonicalProviderForPage(pageIndex: number): string {
		if (this.pool.length > 1) {
			return pickProviderForPage(this.pool, pageIndex);
		}
		return getPref<string>('provider', 'bing-free');
	}
	/** True while a full-PDF translation is running on the local bridge. */
	private exportingPdf = false;
	/** Most recent deep explanation, for copy / save-to-note. */
	private lastExplanation: { passage: string; sections: ExplanationSection[]; pageNumber: number } | null = null;

	constructor(reader: ReaderLike, onClosed: () => void) {
		this.reader = reader;
		this.onClosed = onClosed;
		this.extractor = new TextExtractor(reader, {
			includeReferences: getPref<boolean>('translateReferences', true),
			noTranslate: () => readNoTranslateList()
		});
	}

	get tabID(): string | undefined {
		return this.reader.tabID;
	}

	/** 本会话所属的主窗口 (2.0.4, 审核 P2-17) — 供按窗口维度销毁会话。
	 *  2.0.10 (审核 P3): 改用不带 getMainWindow 兜底的归属判定 —— 缺 _window
	 *  时如实返回 null,disposeWindow 的「保守保留」才名副其实。 */
	getMainWindow(): Window | null {
		try {
			return adapter.getOwnerWindowForReader(this.reader);
		}
		catch {
			return null;
		}
	}

	/** Called whenever the mode changes, so the toolbar can restyle itself. */
	setViewModeListener(listener: (mode: ViewMode) => void): void {
		this.onViewModeChanged = listener;
	}

	async open(mode: ViewMode = 'split'): Promise<void> {
		this.viewMode = mode === 'original' ? 'split' : mode;
		const container = adapter.getTabContainer(this.reader);
		const browser = adapter.getReaderBrowser(this.reader);
		this.split = createSplitView(container, browser);
		// 缩略图 | 原文 | 译文: the reader's own sidebar width is measured and
		// excluded from the split, so 原文 and 译文 divide the REMAINING space
		// equally — not "sidebar+original = translation".
		this.split.setInsetProvider(() => adapter.getViewerInsetWidth(this.reader));
		// Decide the pane's visibility NOW, not after priming.
		//
		// The pane is created visible, and applyViewMode() used to run only
		// after `extractor.prime()` — seconds later. In 覆盖模式 that read as
		// the translation panel popping open and then vanishing on its own,
		// which is exactly what it looked like. Settle it before anything can
		// be seen.
		this.split.setPaneVisible(this.viewMode === 'split' || !getPref<boolean>('privacyNoticeAccepted', false));

		const item = adapter.getReaderItem(this.reader);
		const title = item?.getDisplayTitle?.() ?? (item ? String(item.getField('title') ?? '') : '') ?? 'PDF';

		const pane = this.createPaneAndOverlay(this.split, title);

		this.sync = createSyncController({
			scrollPaneToPage: pageIndex => this.pane?.scrollToPage(pageIndex),
			scrollPaneToPosition: (pageIndex, fraction) => this.pane?.setPdfScrollFraction(pageIndex, fraction),
			scrollPdfToPosition: (pageIndex, fraction) => {
				adapter.setPageScrollFraction(this.reader, pageIndex, fraction);
			},
			navigatePdfToPage: pageIndex => adapter.navigateToPage(this.reader, pageIndex)
		});
		this.sync.enabled = getPref<boolean>('syncScroll', true);

		// Resolve the file hash for cache keys (item.attachmentHash is md5)
		try {
			this.fileHash = item?.attachmentHash ? await item.attachmentHash : '';
		}
		catch {
			this.fileHash = '';
		}
		// open()×destroy 竞态闸 (2.0.7, 审核 P1-1): 上面的 await(以及下面的
		// prime,可达数秒)期间用户关标签/关窗口/禁用插件都会 destroy()。
		// 此前 open() 继续执行: 在销毁**之后**注册 disposePdfEvents 与
		// startPolling —— eventBus 监听与兜底轮询永不解除(tick 首行的
		// destroyed 检查只让它空转,不停止),每次「打开后迅速关闭」泄漏一条;
		// 隐私未接受分支还会对已置 null 的 split/pane 直接调用抛 TypeError。
		if (this.destroyed) {
			return;
		}

		// 5.0: 全篇样式在后台先开算(逐页轻量读文字),与首页渲染并行;
		// 首次抽取最多等它 6 秒。
		void this.extractor.ensureDocumentStyle();
		await this.extractor.prime();
		if (this.destroyed) {
			return; // 同上: prime 期间被销毁,后续注册一律不做
		}
		this.watchAutomaticExplanation();

		if (!await this.showPrivacyOrStart(this.split, pane)) {
			return;
		}

		this.subscribePdfEvents();

		this.installIdentityPrefObservers();
		this.startPolling();
		logger.info(MODULE, `Session opened for tab ${this.reader.tabID}`);
	}

	/** open() 拆出: 建译文面板与覆盖层,接好回调、主题、偏好与引擎菜单。 */
	private createPaneAndOverlay(split: SplitViewHandles, title: string): TranslationPane {
		this.pane = new TranslationPane(split.paneHost, title || 'PDF', paneStrings(), {
			onExplainBlock: (pageIndex, blockId) => {
				const state = this.manager?.getPageState(pageIndex);
				const source = state?.blocks.find(b => b.id === blockId)?.sourceText ?? '';
				void this.explainSelection(source);
			},
			onCopyExplanation: () => this.copyExplanation(),
			onDismissExplanation: () => {
				this.explanationRequest?.abort();
				this.explanationRequest = null;
				this.disposeAutoExplain?.suppressCurrentSelection();
			},
			onSaveExplanationNote: () => void this.saveExplanationToNote(),
			// 菜单栏「解析」: explains the current PDF selection, or the
			// highlighted 译文 block, or asks the reader to select text first.
			onExplainSelection: () => void this.explainSelection(),
			onToggleSync: enabled => this.setSyncEnabled(enabled),
			onRetranslate: () => this.confirmClearCacheRetranslate(), // 菜单栏刷新按钮「清缓存重译全文」= 破坏性,先确认
			onRefreshPage: () => void this.retranslateCurrent(), // 胶囊圆环 = 修复本页 (只补缺,不换引擎不清合格缓存)
			onCancelPage: () => this.cancelCurrentTranslation(), // 胶囊取消 = 停止翻译
			onViewPartial: () => this.viewKeptOriginal(), // 胶囊「查看保留原文」= 定位保留段落
			onDismiss: () => this.dismissTopTask(), // 胶囊 × = 关闭当前通知
			onCollapsedChange: (c) => this.setCapsuleCollapsed(c), // 折叠状态由会话统一管理
			onSaveNote: () => void this.saveSelectionToNote(),
			onShowDiagnostics: () => void this.copyDiagnostics(),
			onCopyCorpus: () => this.copyLayoutCorpus(),
			onExportDiagnosticsFile: () => void this.runExport('diagnostics'),
			onExportCorpusFile: () => void this.runExport('corpus'),
			onSaveTerms: () => this.previewSaveLearnedTerms(), // 2.3.1 item3: 预览并保存到词汇表(不再只复制 TSV)
			onExportPdf: () => void this.exportTranslatedPdf(), // 菜单栏「导出」(2.3.8 从「更多」搬回工具条)
			onOpenSettings: () => this.openSettings(),
			// 5.2.2: the pane's brand icon carries the reading-mode menu (the
			// toolbar button is hidden in side-by-side, where it would repeat it).
			getViewMode: () => this.viewMode,
			onPickViewMode: mode => this.setViewMode(mode),
			onTogglePeekHover: () => {
				const next = !getPref<boolean>('overlayPeekHover', true);
				setPref('overlayPeekHover', next);
				this.setPeekOnHover(next);
			},
			onToggleDimOriginal: () => {
				const next: OverlayDisplayMode = getPref<string>('overlayDisplayMode', 'dim-original') === 'dim-original' ? 'translation-only' : 'dim-original';
				setPref('overlayDisplayMode', next);
				this.setOverlayDisplayMode(next);
			},
			onToggleViewKind: kind => this.applyPaneViewKind(kind, { persist: true }),
			onPickLanguages: (source, target) => this.applyLanguagePick(source, target),
			onPickProvider: providerId => this.applyProviderPick(providerId),
			loadProviderChoices: () => this.configuredProviderChoices(),
			onClose: () => this.close(),
			onSwapSides: () => this.swapSides(),
			onBlockClick: (pageIndex, _blockId) => this.sync?.onPaneNavigated(pageIndex),
			onScrolledToPage: pageIndex => this.sync?.onPaneNavigated(pageIndex),
			onScrollIntent: () => this.sync?.guard.takeControl('pane'),
			onScrollPosition: (pageIndex, fraction) => this.sync?.onPanePositionChanged(pageIndex, fraction),
			onAcceptPrivacy: () => {
				setPref('privacyNoticeAccepted', true);
				this.applyViewMode();
				this.startTranslating();
			}
		});
		this.pane.setTheme(adapter.isDarkTheme(this.reader) ? 'dark' : 'light');
		// 此前主题只在这里读一次,之后窗格永远停在建立时的那个主题 ——
		// 开着窗格切换系统/Zotero 主题,Zotero 其余界面当场变,窗格不变。
		this.disposeTheme = adapter.watchTheme(this.reader, (dark) => {
			this.pane?.setTheme(dark ? 'dark' : 'light');
		});
		this.pane.setPaneSide(getPref<string>('paneSide', 'right') === 'left' ? 'left' : 'right');
		this.pane.setShowOriginal(getPref<boolean>('showOriginal', false));
		this.pane.setSyncEnabled(getPref<boolean>('syncScroll', true));
		this.overlay = new PdfOverlay(this.reader, {
			onCancel: () => this.cancelCurrentTranslation(),
			onRetry: () => void this.retranslateCurrent(),
			onViewPartial: () => this.viewKeptOriginal(), // switch to pane + locate the kept blocks
			onDismiss: () => this.dismissTopTask(),
			onCollapsedChange: (c) => this.setCapsuleCollapsed(c), // 折叠状态由会话统一管理
			onRefreshRing: () => void this.retranslateCurrent() // ring → 刷新本页
		});
		// 覆盖层与面板共用同一个页面渲染器 (3.1.0):同一页在两种模式下同一套排版。
		this.overlay.setPageRenderer((pageIndex, host, width, signal) => this.renderDocPage(pageIndex, host, width, signal));
		this.overlay.setDisplayMode(getPref<OverlayDisplayMode>('overlayDisplayMode', 'dim-original'));
		this.overlay.setPeekOnHover(getPref<boolean>('overlayPeekHover', true));
		this.pane.setArticleFontSize(getPref<number>('articleFontSize', 16));
		// 整页对照: the pane shows the whole document; each page renders as
		// the original until its translation completes, then swaps.
		this.pane.setPageRenderer((pageIndex, slot, width, signal) => this.renderDocPage(pageIndex, slot, width, signal));
		this.installDocumentLayout();
		// 左右对照 = 原文左 / 版面级重排的整页译文右. 文章流 stays one click
		// away in the pane header for anyone who wants plain continuous text.
		this.pane.setViewKind(getPref<'page' | 'article'>('paneView', 'page'));
		{
			const providerId = getPref<string>('provider', 'bing-free');
			// 5.0: 菜单只列已设置的引擎。先用同步可得的信息(免费引擎 + 当前
			// 引擎 + 端点/本地配置)占位,凭据库查完再替换;每次打开菜单还会重取。
			this.pane.setProviderChoices(this.providerChoicesFrom(new Set()), providerId);
			void this.configuredProviderChoices().then(choices => {
				this.pane?.setProviderChoices(choices, getPref<string>('provider', 'bing-free'));
			}).catch(() => {/* 保留占位清单 */});
			this.pane.setProviderInfo(providerDisplayName(getProvider(providerId)), providerId);
			const prefSource = getPref<string>('sourceLanguage', 'auto');
			const prefTarget = getPref<string>('targetLanguage', 'auto');
			this.pane.setLanguageCodes(prefSource, prefTarget);
			this.pane.setLanguagePair(languageLabel(prefSource), languageLabel(prefTarget));
		}
		return this.pane;
	}

	/**
	 * open() 拆出: 隐私说明未接受时先展示说明,否则应用视图并开始翻译。
	 * 返回 false 表示等待期间会话已被销毁,调用方必须停止后续注册。
	 */
	private async showPrivacyOrStart(split: SplitViewHandles, pane: TranslationPane): Promise<boolean> {
		if (!getPref<boolean>('privacyNoticeAccepted', false)) {
			const settings = await this.providerSettings();
			if (this.destroyed) {
				return false; // P1-1: providerSettings 查密钥库最长 4s,期间可被销毁
			}
			const provider = getProvider(getPref<string>('provider', 'bing-free'));
			// The notice lives in the pane, so it must be on screen to be read.
			split.setPaneVisible(true);
			pane.showPrivacyNotice(endpointHost(settings, provider.defaultBaseURL));
		}
		else {
			this.applyViewMode();
			// Instant acknowledgement of the click: the first page's real counts
			// arrive once extraction finishes; until then show an indeterminate
			// "识别段落" capsule (segTotal 0 → indeterminate ring).
			this.pushOverlayProgress({
				phase: 'translating',
				currentPage: adapter.getCurrentPageIndex(this.reader) + 1,
				totalPages: adapter.getPageCount(this.reader),
				segTotal: 0,
				segTranslated: 0,
				segPlaced: 0,
				kept: 0
			});
			this.startTranslating();
		}
		return true;
	}

	/** open() 拆出: 订阅 PDF.js 的滚动、渲染与文本层事件。 */
	private subscribePdfEvents(): void {
		// PDF.js events: the pane renders its pages itself now, so left-side
		// re-renders and zooms no longer force a rebuild. The stream drives
		// 同步滚动 (following the reader's position continuously) AND — 2.2.9,
		// item1 — 事件驱动的页同步: updateviewarea 每滚动帧触发 syncCurrentPage
		// (廉价比较、幂等),翻页当帧即被捕捉,350ms 轮询从此只是兜底。
		this.disposePdfScrollIntent = adapter.onPdfScrollIntent(this.reader, () => this.sync?.guard.takeControl('pdf'));
		this.disposePdfEvents = adapter.onPdfRenderEvents(this.reader, (pageIndex) => {
			if (this.destroyed) {
				return;
			}
			if (!this.isWindowHidden()) {
				this.syncCurrentPage();
			}
			if (pageIndex !== null) {
				return;
			}
			// Zoom on the left → the right pages match the new glyph size.
			this.pane?.setDisplayScale(this.actualPxPerPoint());
			if (this.sync?.enabled && this.sync.guard.shouldPropagate('pdf')) {
				const current = adapter.getCurrentPageIndex(this.reader);
				this.pane?.setPdfPageGap(adapter.getPageGap(this.reader, current));
				const fraction = adapter.getPageScrollFraction(this.reader, current);
				if (fraction !== null) {
					this.sync.onPdfPositionChanged(current, fraction);
				}
			}
		});

		// 2.9.2: 文本层渲染完的那一刻,把释放过的页立刻捡回来。
		//
		// 2.9.1 让抽取遇到"没渲染"时立刻放手(抽取人均 864 ms → 139 ms),但同一份
		// 日志里 `text-layer-not-rendered` 释放 29 → 52、`releasedPending` 8 → 27 ——
		// 因为**预取本来就发生在页面渲染之前**,不等就几乎必然落空。靠翻页轮询去
		// 补是在猜"现在渲染好了吗";而 PDF.js 自己会在渲染完时发这个事件,那是
		// 确定的信号。在这一刻重抽,命中率接近 100%,一次配额都不浪费。
		//
		// 单独订阅 `textlayerrendered`:上面那个订阅收的是全部渲染事件,分不出
		// 是哪一种,而 `pagerendered`(画布画完)早于文本层,拿它当信号会又一次落空。
		this.disposeTextLayerEvents = adapter.onPdfRenderEvents(this.reader, (pageIndex) => {
			if (this.destroyed || pageIndex === null) {
				return;
			}
			this.manager?.onPageRendered(pageIndex);
		}, ['textlayerrendered']);
	}

	/**
	 * 设置窗口的配置变更也走静默重启 (2.0.9, 审核 P2-4)。
	 *
	 * 缓存身份(settingsHash 六成分、customPrompt、glossary、noTranslate、
	 * provider/模型/语言)在**落盘时**现读 pref —— quiesceThenReconfigure 只
	 * 覆盖菜单栏换语言/换引擎两条路径,Preferences 窗口写 providerProfiles
	 * (温度/端点/推理强度)、术语表、不译词等时没有任何会话通知: 翻译中改
	 * 温度 → 该页后续请求用新配置、已完成 chunk 是旧配置产物 → 页面结束时
	 * 按**新** settingsHash 落盘,旧配置译文永久占据新身份,v5「改配置旧译文
	 * 失效」的意图被反向绕过。现在对每个参与身份的 pref 注册观察者,去抖后
	 * 走与菜单路径相同的 quiesce+restart(观察者只在 pref 已变之后收敛,变更
	 * 与收敛之间的窗口从「无限」缩到毫秒级)。
	 */
	private installIdentityPrefObservers(): void {
		const IDENTITY_PREFS = [
			'providerProfiles',
			'customPrompt',
			'glossaryGlobal',
			'noTranslateList',
			'useContext',
			'parallelProviders',
			'provider',
			'apiBaseURL',
			'model',
			'sourceLanguage',
			'targetLanguage'
		] as const;
		for (const key of IDENTITY_PREFS) {
			try {
				this.identityPrefObservers.push(registerPrefObserver(key, () => {
					// 5.2 (审核 D-01): stop saving at once, not after the 400 ms debounce.
					this.identityWriteGate.prefChanged(this.applyingConfigChange);
					// 菜单路径的 apply() 自己会 restart —— 它设 pref 触发的观察
					// 事件必须忽略,否则双重启。
					if (this.destroyed || this.applyingConfigChange) {
						return;
					}
					if (this.identityRestartTimer !== null) {
						clearTimeout(this.identityRestartTimer);
					}
					// 去抖: 关闭设置窗口常一次性落多个 pref,合并成一次重启。
					this.identityRestartTimer = setTimeout(() => {
						this.identityRestartTimer = null;
						if (this.destroyed) {
							return;
						}
						logger.info(MODULE, 'Cache-identity pref changed outside the menu; quiescing and restarting');
						void this.quiesceThenReconfigure(() => {
							// pref 已经变了,这里只把面板头部同步到新配置。
							const pid = getPref<string>('provider', 'bing-free');
							try {
								this.pane?.setProviderInfo(providerDisplayName(getProvider(pid)), pid);
							}
							catch { /* 未知 provider id: 面板标签保持原样 */ }
							const src = getPref<string>('sourceLanguage', 'auto');
							const tgt = getPref<string>('targetLanguage', 'auto');
							this.pane?.setLanguageCodes(src, tgt);
							this.pane?.setLanguagePair(languageLabel(src), languageLabel(tgt));
						});
					}, 400);
				}));
			}
			catch (e) {
				logger.warn(MODULE, `identity pref observer failed for ${key}`, e);
			}
		}
	}

	private startTranslating(): void {
		// 先等池就绪再排任务 (2.0.10, 审核 P3): rebuildPool 内含 getApiKey,
		// 慢密钥库/首次解锁可达秒级 —— 此前 fire-and-forget,空窗内 pool 为
		// 空,canonicalProviderForPage/providerForPage 都退化为主引擎: 多服务
		// 商池的首屏页 readCache/writeCache 键与 lane 都落在错误引擎(上一
		// 会话写的是池内规范键 → 必然 miss 白重译)。
		void this.rebuildPool().catch(() => {/* 池判定尽力而为 */}).then(() => {
			if (!this.destroyed) {
				this.startTranslatingWithPool();
			}
		});
	}

	private startTranslatingWithPool(): void {
		if (this.manager || this.destroyed) {
			if (this.manager) {
				this.manager.setCurrentPage(adapter.getCurrentPageIndex(this.reader));
			}
			return;
		}
		this.manager = new TranslationManager(this.translationDeps(), this.translationEvents(), {
			// The global cap is set properly by applyConcurrencyPlan() below
			// (sum of each enabled provider's own lane cap); this initial value
			// is just a safe floor until that runs.
			maxConcurrent: 24,
			reservedForeground: 1,
			prefetch: getPref<boolean>('autoPrefetch', true)
		});
		this.applyConcurrencyPlan();
		const page = adapter.getCurrentPageIndex(this.reader);
		this.lastPageIndex = page;
		this.pane?.setCurrentPage(page);
		if (!this.quiescing) { // P3 (2.0.10): quiesce 封口
			this.manager.setCurrentPage(page);
		}
	}

	/** startTranslatingWithPool 拆出: 翻译管理器依赖的宿主能力(抽取、请求、缓存、调度)。 */
	private translationDeps(): TranslationDeps {
		return {
			extractPage: pageIndex => this.extractor.extractPage(pageIndex),
			extractRenderedPage: pageIndex => this.extractor.extractRenderedPage(pageIndex),
			extractPathOf: pageIndex => this.extractor.extractPathFor(pageIndex),
			extractPhasesOf: pageIndex => this.extractor.extractPhasesFor(pageIndex),
			translateRequest: (request, signal, hooks) => this.translateRequest(request, signal, hooks),
			restoreSnapshot: async pageIndex => {
				const saved = await this.pageArchive.get(pageIndex);
				if (!saved?.blocks?.length || !saved.translations?.length) return null;
				const diagnostics = saved.diagnostics as { status?: string; metrics?: PageTranslationState['diagnostics'] } | undefined;
				const translations = new Map(saved.translations.map(t => [t.id, t.translatedText]));
				const blocks = saved.blocks as SourceBlock[];
				return {
					pageIndex,
					blocks,
					translations,
					status: diagnostics?.status === 'done' ? 'done' : 'idle',
					diagnostics: diagnostics?.metrics,
					cached: blocks.every(b => b.translationMode === 'preserve' || translations.has(b.id))
				};
			},
			readCache: (pageIndex, blocks) => this.readPageCacheAnyProvider(pageIndex, blocks),
			writeCache: async (pageIndex, blocks, translations) => {
				if (!this.identityWriteGate.writesAllowed) return false; // 5.2 (D-01)
				const parts = await this.cacheKey(
					pageIndex,
					blocks.map(contextualSourceText),
					undefined,
					blocks.map(b => b.sourceText).join('\n').slice(0, 2000)
				);
				if (parts) {
					// producedBy = 运行时引擎 (P3, 2.0.10, 仅诊断): 键是规范引擎的。
					return await cacheManager.writePage(parts, translations, this.providerForPage(pageIndex));
				}
				return false;
			},
			// 段落级缓存: per-segment store scoped by provider/model/prompt/
			// glossary, beneath the page cache. 普通刷新 (圆环) reuses it.
			readSegments: async (pageIndex, hashes) => {
				const parts = await this.segmentContext(pageIndex);
				return parts ? cacheManager.readSegments(parts, hashes) : null;
			},
			writeSegments: async (pageIndex, entries) => {
				if (!this.identityWriteGate.writesAllowed) return; // 5.2 (D-01)
				const parts = await this.segmentContext(pageIndex);
				if (parts) {
					await cacheManager.writeSegments(parts, entries);
				}
			},
			getLanguages: sample => this.resolveLanguages(sample),
			getDocumentTitle: () => {
				const item = adapter.getReaderItem(this.reader);
				return item?.getDisplayTitle?.() ?? '';
			},
			getGlossary: () => this.loadGlossary(),
			getNoTranslate: () => readNoTranslateList(),
			// 内存淘汰的"在用"判据 (2.8.3, 性能第四批): 当前阅读页、面板上
			// 仍挂着内容的页、以及正在重建的页,都不许被卸掉完整内容。
			isPageInUse: (pageIndex: number) =>
				pageIndex === adapter.getCurrentPageIndex(this.reader)
				|| this.pane?.hasMountedPage(pageIndex) === true
				// 2.8.6 (导出方案 P1): 导出器正在读的那一页也算在用 —— 逐页短时
				// 保护,读完立即释放,不在整个导出期间全局暂停淘汰。
				|| this.exportPins.has(pageIndex),
			useContext: () => getPref<boolean>('useContext', true),
			continuityIdentity: () => this.continuityNamespace(),
			pageCount: () => adapter.getPageCount(this.reader),
			// Each page's provider LANE — lets the scheduler cap providers
			// independently and reserve a foreground slot for the current one.
			laneFor: (pageIndex: number) => this.providerForPage(pageIndex),
			poolSize: () => this.pool.length,
			// 5.0 对冲: 只找测得最快、且不是当前这家的大模型;没有数据就不对冲。
			hedgeProviderFor: (_pageIndex: number, current: string) =>
				this.pool.length > 1 ? fastestProvider(this.pool, this.manager?.providerThroughput() ?? {}, current) : ''
		};
	}

	/** startTranslatingWithPool 拆出: 管理器回调(页面更新、引擎熔断)。 */
	private translationEvents(): ManagerEvents {
		return {
			onPageUpdate: state => this.onPageUpdate(state),
			// 熔断: this page's engine keeps dropping/echoing ids → deal its
			// REMAINING requests to the next engine in the pool. With a single
			// configured provider there is no backup — log and continue.
			onProviderUnstable: (pageIndex, missingRatio) => {
				const pct = Math.round(missingRatio * 100);
				if (this.pool.length > 1) {
					this.pageProviderOffset.set(pageIndex, ((this.pageProviderOffset.get(pageIndex) ?? 0) + 1) % this.pool.length);
					logger.warn(MODULE, `page ${pageIndex + 1}: engine unstable (${pct}% missing) → switching to ${this.providerForPage(pageIndex)}`);
				}
				else {
					logger.warn(MODULE, `page ${pageIndex + 1}: engine unstable (${pct}% missing); no backup provider configured`);
				}
			}
		};
	}

	/**
	 * 读页缓存: 先用规范引擎的键;没有再探测池里其他服务商各自的整页缓存
	 * (2.2.1, 发送前查全服务商缓存),任一家译过就直接复用。
	 */
	private async readPageCacheAnyProvider(pageIndex: number, blocks: SourceBlock[]): Promise<TranslatedBlock[] | null> {
		const texts = blocks.map(contextualSourceText);
		const sample = blocks.map(b => b.sourceText).join('\n').slice(0, 2000);
		const parts = await this.cacheKey(pageIndex, texts, undefined, sample);
		if (parts) {
			const hit = await cacheManager.readPage(parts);
			if (hit) {
				return hit;
			}
		}
		// 发送前查全服务商缓存 (2.2.1, 计划 第三批 item1 · Codex API-P1):
		// 规范键 miss 后,遍历池内其余已启用服务商各自的完整页缓存 ——
		// 只要**任一**服务商曾译过这页(上个会话主译的引擎、池变动前的
		// 拥有者、熔断换过的引擎),就直接复用、绝不重付费。跨会话/增删
		// 服务商后最常见的「白重译一整篇」由此根治。命中键与规范键不同
		// 不回写(读写键仍恒等,下次仍靠这层探测,成本只是几次文件存在性
		// 检查;getApiKey 已 memoize,构键几乎零开销)。
		if (this.pool.length > 1) {
			const canonical = parts?.provider;
			for (const pid of this.pool) {
				const alt = await this.cacheKey(pageIndex, texts, pid, sample);
				if (!alt || alt.provider === canonical) {
					continue;
				}
				const hit = await cacheManager.readPage(alt);
				if (hit) {
					return hit;
				}
			}
		}
		return null;
	}

	/**
	 * 每服务商独立限流 + 自动全局并发: translate the current provider pool into
	 * per-lane page caps and a global cap (their sum, clamped 2–24), and size the
	 * prefetch window to the pool. The 最大并行页面数 setting is an OPTIONAL
	 * ceiling: 0 = auto (pure per-provider sum); >0 caps the global total. Called
	 * on manager creation and whenever the pool changes.
	 */
	private applyConcurrencyPlan(): void {
		if (!this.manager) {
			return;
		}
		const caps = this.poolCapabilities();
		const mode = normalizePerfMode(getPref<string>('perfMode', DEFAULT_PERF_MODE));
		const plan = poolLanePlan(caps, mode, mode === 'custom' ? this.customConcurrency() : undefined);
		// 全局上限 is now a plain user number (1–24, default 12), no 0=auto. The
		// scheduler enforces min(globalMax, Σ lane caps, schedulable pages), so
		// setting 24 never forces providers past their own lanes.
		const globalMax = normalizeGlobalMax(getPref<number>('maxConcurrentRequests', GLOBAL_MAX_DEFAULT));
		this.manager.setLaneCaps(plan.laneBands);
		this.manager.setGlobalConcurrency(globalMax);
		const win = prefetchWindowFor(mode, Math.max(1, this.pool.length));
		this.manager.setPrefetchWindow(win.forward, win.backward);
		logger.info(
			MODULE,
			`Concurrency plan: mode=${mode}, global ${globalMax}, ~${Math.min(globalMax, plan.initialSum)} parallel, lanes ${
				JSON.stringify(plan.laneBands)
			}, prefetch +${win.forward}/-${win.backward}`
		);
	}

	/**
	 * px-per-point derived from the LEFT page's ACTUAL rendered size, not from
	 * viewport.scale — so the right page ends up the same CSS pixel size as the
	 * PDF page beside it (≤1px), instead of a re-derived size that drifts. Falls
	 * back to the viewer scale when the current page isn't measurable yet.
	 */
	private actualPxPerPoint(): number {
		try {
			const idx = adapter.getCurrentPageIndex(this.reader);
			const div = adapter.getPageView(this.reader, idx)?.div;
			const pts = adapter.getAllPageSizes(this.reader)?.[idx];
			if (div?.clientWidth && pts?.width) {
				return div.clientWidth / pts.width;
			}
		}
		catch {
			// fall through
		}
		return adapter.getViewerPxPerPoint(this.reader);
	}

	/** Per-provider custom concurrency values (custom mode), from the pref JSON. */
	private customConcurrency(): Record<string, number> {
		try {
			const raw = JSON.parse(getPref<string>('providerConcurrency', '{}'));
			if (raw && typeof raw === 'object') {
				const out: Record<string, number> = {};
				for (const [k, v] of Object.entries(raw)) {
					if (typeof v === 'number' && Number.isFinite(v)) {
						out[k] = v;
					}
				}
				return out;
			}
		}
		catch {
			// malformed pref → defaults
		}
		return {};
	}

	/** The current pool as capability descriptors (id + key + local). */
	private poolCapabilities(): ProviderCapability[] {
		const caps: ProviderCapability[] = this.pool.map((id) => {
			const p = getProvider(id);
			const local = id === 'ollama' || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(p.defaultBaseURL || '');
			return { id, requiresApiKey: p.requiresApiKey, local };
		});
		return caps.length ? caps : [{ id: 'bing-free', requiresApiKey: false, local: false }];
	}

	private resolveLanguages(sample: string): { source: string; target: string } {
		const prefSource = getPref<string>('sourceLanguage', 'auto');
		const prefTarget = getPref<string>('targetLanguage', 'auto');
		// 5.2 (审核 D-04): decided once enough text has been seen, not frozen on
		// the first (possibly two-word) sample.
		this.detectedSource = this.sourceLatch.resolve(sample);
		const source = prefSource !== 'auto' ? prefSource : this.detectedSource;
		const target = prefTarget !== 'auto' ? prefTarget : defaultTargetFor(/^zh(?:-|$)/i.test(source) ? 'zh' : source === 'en' ? 'en' : 'other');
		// Display the same effective pair sent to providers; explicit choices win.
		this.pane?.setLanguagePair(languageLabel(source), languageLabel(target));
		return { source, target };
	}

	private async providerSettings(): Promise<ProviderSettings & { allowInsecureHTTP?: boolean }> {
		return this.providerSettingsFor(getPref<string>('provider', 'bing-free'));
	}

	/**
	 * Settings for one pool member. EVERY provider — primary and parallel alike
	 * — reads its OWN Base URL / model from its own profile (0.9.3). Overrides
	 * belong to the provider they were typed for; leaking an OpenAI base URL or
	 * model into a Gemini request was the cross-provider bleed this replaces.
	 */
	private async providerSettingsFor(providerId: string): Promise<ProviderSettings & { allowInsecureHTTP?: boolean }> {
		const profiles = parseProviderProfiles(getPref<string>('providerProfiles', '{}'));
		const { apiBaseURL, model } = effectiveProviderConfig(profiles, providerId);
		const profile = profiles[providerId] ?? {};
		// 注册 URL 内凭据 (2.1.0, 审核 S1): ?key=… 形式的密钥不经 getApiKey,
		// 在这里入库让 sanitizer 精确替换能命中它(诊断/日志/回显)。
		registerUrlCredentials(apiBaseURL);
		registerUrlCredentials((profile.apiPath ?? '').trim());
		const apiKey = await getApiKey(providerId);
		return {
			providerId,
			apiBaseURL,
			apiKey,
			model,
			timeoutMs: getPref<number>('timeoutMs', 60000),
			customPrompt: getPref<string>('customPrompt', ''),
			allowInsecureHTTP: getPref<boolean>('allowHTTPEndpoint', false),
			// Advanced, opt-in per-provider params (unset → request unchanged).
			apiPath: (profile.apiPath ?? '').trim() || undefined,
			reasoning: profile.reasoning,
			maxOutputTokens: profile.maxOutputTokens,
			temperature: profile.temperature
		};
	}

	/** Rebuild the pool: primary + every checked extra that is actually usable. */
	private async rebuildPool(): Promise<void> {
		const primary = getPref<string>('provider', 'bing-free');
		let extras: string[] = [];
		try {
			const raw = JSON.parse(getPref<string>('parallelProviders', '[]'));
			extras = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
		}
		catch {
			extras = [];
		}
		const usable: string[] = [];
		for (const id of extras) {
			try {
				const provider = getProvider(id);
				if (!provider.requiresApiKey || (await getApiKey(id)).length > 0) {
					usable.push(id);
				}
				else {
					logger.warn(MODULE, `并行服务商 ${id} 未配置密钥, 已跳过`);
				}
			}
			catch {
				// unknown id in the pref — ignore
			}
		}
		this.pool = buildPool(primary, usable);
		if (this.pool.length > 1) {
			logger.info(MODULE, `Provider pool: ${this.pool.join(' + ')}`);
		}
		// Pool membership changed → recompute per-lane caps, global cap, window.
		this.applyConcurrencyPlan();
	}

	/** Shared by page translation and manual/automatic deep analysis. */
	private providerEndpointAllowed(settings: ProviderSettings, defaultBaseURL: string): boolean {
		return providerEndpointAllowed(settings, defaultBaseURL, getPref<boolean>('localOnlyMode', false));
	}

	private assertProviderEndpointAllowed(settings: ProviderSettings, defaultBaseURL: string): void {
		assertProviderEndpointAllowed(settings, defaultBaseURL, getPref<boolean>('localOnlyMode', false));
	}

	/** 5.4: the request path itself lives in requestExit.ts; the session supplies its state. */
	private translateRequest(request: TranslationRequest, signal: AbortSignal, hooks?: TranslateHooks): Promise<TranslationResponse> {
		return sendTranslationRequest(
			{
				pool: () => this.pool,
				providerForPage: pageIndex => this.providerForPage(pageIndex),
				defaultProvider: () => getPref<string>('provider', 'bing-free'),
				providerSettingsFor: id => this.providerSettingsFor(id),
				localOnly: () => getPref<boolean>('localOnlyMode', false),
				translateUnits: (req, translateRaw, sig, settings, h) => this.translateUnits(req, translateRaw, sig, settings, h)
			},
			request,
			signal,
			hooks
		);
	}

	/** Language-model requests go through shared sentence units, stored under their own namespace. */
	private translateUnits(
		request: TranslationRequest,
		translateRaw: TranslateRaw,
		signal: AbortSignal,
		settings: ProviderSettings,
		hooks?: TranslateHooks
	): Promise<TranslationResponse> {
		// Explicit settings scope the shared unit; dynamic learned terms must not
		// split one sentence back into independent translations on adjacent pages.
		// 5.2 (审核 D-03): the unit's identity is the provider that translates it, not every profile.
		const useContext = getPref<boolean>('useContext', true);
		const namespace = unitNamespace(
			this.configIdentity(),
			useContext,
			{ providerId: settings.providerId, model: settings.model, settingsHash: settingsIdentityHash(settings, useContext) },
			PROMPT_VERSION,
			{ source: request.sourceLanguage, target: request.targetLanguage }
		);
		return this.continuationUnits.translate(request, translateRaw, signal, namespace, {
			noTranslate: readNoTranslateList(),
			glossary: this.loadGlossary(),
			onProgress: hooks?.onProgress,
			readUnit: async key => {
				const parts = await this.segmentContext(0);
				if (!parts) return null;
				const stored = (await cacheManager.readSegments(parts, [key])).get(key);
				if (!stored) return null;
				try {
					const parsed: unknown = JSON.parse(stored);
					return Array.isArray(parsed) && parsed.every(t => typeof t === 'string') ? parsed as string[] : null;
				} catch {
					return null;
				}
			},
			writeUnit: async (key, translations) => {
				if (!this.identityWriteGate.writesAllowed) return; // 5.2 (D-01): settings changed mid-flight
				const parts = await this.segmentContext(0);
				if (!parts) throw new PaperMirrorError('CACHE_CORRUPT', getString('papermirror-error-unit-not-saved'), { retryable: true });
				const encoded = JSON.stringify(translations);
				await cacheManager.writeSegments(parts, [{ hash: key, translatedText: encoded }]);
				const persisted = (await cacheManager.readSegments(parts, [key])).get(key);
				if (persisted !== encoded) throw new PaperMirrorError('CACHE_CORRUPT', getString('papermirror-error-unit-not-saved'), { retryable: true });
			}
		});
	}

	private async cacheKey(pageIndex: number, texts: string[], providerId?: string, sourceSample?: string): Promise<CacheKeyParts | null> {
		const item = adapter.getReaderItem(this.reader);
		if (!item) {
			return null;
		}
		// 规范引擎,不是运行时引擎 (P2-16): 读写键必须恒等,见 canonicalProviderForPage。
		// providerId 省略 = 规范引擎(读写恒等);显式传入用于「发送前查全服务商缓存」
		// (2.2.1, item1)—— 用池内其它服务商各自的键探测同一页是否已被译过。
		const chosen = providerId ?? this.canonicalProviderForPage(pageIndex);
		const settings = await this.providerSettingsFor(chosen);
		const languages = this.resolveLanguages(sourceSample ?? texts.join('\n').slice(0, 2000));
		// 5.4: assembled in cacheIdentity.ts.
		return pageCacheKeyParts({ ...this.identityInput(item.key, settings), pageIndex, languages, texts });
	}

	/** 5.4: what both the page key and the segment context are built from. */
	private identityInput(attachmentKey: string, settings: ProviderSettings): IdentityInput {
		return {
			attachmentKey,
			fileHash: this.fileHash,
			settings,
			config: this.configIdentity(),
			useContext: getPref<boolean>('useContext', true),
			promptVersion: PROMPT_VERSION
		};
	}

	/** 5.2 (审核 D-03): only what changes a translation; see cacheIdentity.ts. */
	private continuityNamespace(): string {
		return blockContinuityIdentity(this.configIdentity(), getPref<boolean>('useContext', true));
	}

	private loadGlossary(): GlossaryRule[] {
		return parseGlossaryJSON(getPref<string>('glossaryGlobal', '[]'));
	}

	/**
	 * 会改变译文的「配置身份」的哈希 (审核 P1-9/P1-10)。
	 *
	 * 集中在一处读取,页面键与段落 context 共用 —— 此前两个方法各自读 pref,
	 * 字段集合还不一致(段落有 glossaryHash、页面没有),既容易漂移,也让
	 * 「改了术语表/不译词旧译文应失效」的意图被先命中的页面缓存整层短路。
	 */
	private configIdentity(): ConfigIdentity {
		return configIdentityOf({
			customPrompt: getPref<string>('customPrompt', ''),
			glossary: getPref<string>('glossaryGlobal', '[]'),
			noTranslate: String(getPref<string>('noTranslateList', '') ?? '')
		});
	}

	/** Context parts scoping the per-segment store (see cacheSchema). */
	private async segmentContext(pageIndex: number): Promise<SegmentContextParts | null> {
		const item = adapter.getReaderItem(this.reader);
		if (!item) {
			return null;
		}
		// 规范引擎 (P2-16): 段落 store 的读写 context 同样必须恒等。
		const settings = await this.providerSettingsFor(this.canonicalProviderForPage(pageIndex));
		return segmentContextParts(this.identityInput(item.key, settings));
	}

	private archivePage(state: PageTranslationState, placement = false): void {
		this.pageArchive.put(state.pageIndex, pageContentKey(state.blocks, state.translations), {
			spans: null,
			spansMissing: 'missing:not-rendered',
			blocks: state.blocks,
			blocksSource: 'archived',
			diagnostics: (placement
				? joinPlacementOutcome(
					[this.manager?.exportPageDiagnostics(state.pageIndex)] as Parameters<typeof joinPlacementOutcome>[0],
					this.abandonedBlocks
				)[0]
				: this.manager?.exportPageDiagnostics(state.pageIndex)) as Record<string, unknown>,
			check: { structureMatch: 'as-translated', blocksCompared: state.blocks.length },
			translations: [...state.translations].map(([id, translatedText]) => ({ id, translatedText })),
			translationSource: 'archived',
			...(placement
				? {
					placement: {
						stats: this.placementStats.get(state.pageIndex),
						abandoned: this.abandonedBlocks.get(state.pageIndex),
						geometryAudit: this.geometryAudits.get(state.pageIndex)
					}
				}
				: {}),
			...(placement && this.placementProbe.has(state.pageIndex) ? { probe: this.placementProbe.get(state.pageIndex) } : {})
		}, placement);
	}
	private resetPageArchive(): void {
		this.continuationUnits.clear();
		void this.pageArchive.close();
		this.pageArchive = temporaryPageArchive();
		this.ledger.resetPlacementAll();
	}
	private onPageUpdate(state: PageTranslationState): void {
		if (this.destroyed) {
			return;
		}
		const key = pageContentKey(state.blocks, state.translations);
		if (this.placementKeys.get(state.pageIndex) !== key) {
			this.ledger.resetPlacement(state.pageIndex);
		}
		if (state.blocks.length && (state.status === 'done' || state.status === 'error' || (state.status === 'idle' && state.translations.size > 0))) {
			this.archivePage(state);
		}
		this.pane?.renderPage(state);
		this.overlay?.setPageData(state.pageIndex, { blocks: state.blocks, translations: state.translations });
		if (state.pageIndex === this.lastPageIndex) {
			// ONE status system: the capsule. All translation-process feedback
			// flows through pushOverlayProgress — never the old pane.setStatus,
			// which caused the "✓ 已翻译" + "0%" double display. The FINAL
			// done/partial state is posted only by reportPlacement(), so we
			// never show "done" before layout has actually finished.
			const common = {
				currentPage: state.pageIndex + 1,
				totalPages: adapter.getPageCount(this.reader),
				segTotal: state.blocks.filter(block => block.translationMode !== 'preserve').length,
				segTranslated: state.translations.size
			};
			switch (state.status) {
				case 'translating':
				case 'extracting':
					this.pushOverlayProgress({
						...common,
						phase: 'translating',
						segPlaced: 0,
						kept: 0,
						...(state.stalled ? { stalled: true, provider: this.currentProviderName() } : {})
					});
					break;
				case 'done':
					// Translation finished; placement runs next. Keep the ring at
					// its translation level (no reset to 0%) and say 正在适配排版;
					// reportPlacement() posts the real done/partial when placed.
					this.pushOverlayProgress({ ...common, phase: 'laying-out', segPlaced: 0, kept: 0 });
					break;
				case 'error':
					this.pushOverlayProgress({
						...common,
						phase: 'failed',
						message: userFailureMessage(state.error, this.currentProviderName()) ?? state.error?.message ?? getString('papermirror-status-error'),
						segPlaced: 0,
						kept: 0
					});
					break;
				case 'no-text-layer':
					this.pushOverlayProgress({ ...common, phase: 'failed', message: getString('papermirror-no-text-layer'), segPlaced: 0, kept: 0 });
					break;
			}
		}
	}

	/**
	 * Push a progress model to the status capsule of whichever surface is
	 * visible: the on-page capsule in 覆盖原文 mode, the pane capsule in 对照翻译
	 * mode. The inactive surface's capsule is dismissed so only one ever shows.
	 */
	/** 5.3: the current translation service, as the interface names it. */
	private currentProviderName(): string {
		try {
			return providerDisplayName(getProvider(getPref<string>('provider', 'bing-free')));
		}
		catch {
			return getPref<string>('provider', 'bing-free');
		}
	}

	/** Route a translation/export progress model into the task queue. */
	private pushOverlayProgress(model: OverlayProgress): void {
		this.setTask(model.task === 'export' ? 'export' : 'translation', model);
	}

	/**
	 * A NON-translation failure (save note, copy, clear cache, open) surfaced in
	 * the capsule as its own task. retryable:false → the capsule shows a × that
	 * dismisses this task, never a 重试 that would wrongly re-translate.
	 */
	private pushFailure(message: string): void {
		this.setTask('notice', {
			phase: 'failed',
			message,
			retryable: false,
			currentPage: adapter.getCurrentPageIndex(this.reader) + 1,
			totalPages: adapter.getPageCount(this.reader),
			segTotal: 0,
			segTranslated: 0,
			segPlaced: 0,
			kept: 0
		});
	}

	/**
	 * The task queue behind the single capsule. Several tasks can be live at
	 * once (a page translating WHILE a PDF exports); the capsule shows the
	 * highest-priority one instead of whichever updated last, so export and
	 * translation no longer flip-flop over each other. done/cancelled tasks
	 * self-clear after a moment; failed/partial persist until replaced or
	 * dismissed.
	 */
	private setTask(id: string, model: OverlayProgress | null): void {
		const timer = this.taskHideTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			this.taskHideTimers.delete(id);
		}
		if (!model) {
			this.tasks.delete(id);
			this.renderTopTask();
			return;
		}
		this.tasks.set(id, model);
		// done/cancelled linger ~2.2s as a full message, then clear. On DONE we
		// also auto-collapse: the capsule shrinks to the resting bottom-right
		// ring (idle) instead of vanishing. A transient 'notice' (copied / saved /
		// cache cleared) flashes ~1.9s then clears WITHOUT collapsing. failed and
		// partial NEVER auto-clear or auto-collapse — they wait for the user.
		if (model.phase === 'done' || model.phase === 'cancelled' || model.phase === 'notice') {
			const collapseAfter = model.phase === 'done';
			const ms = model.phase === 'notice' ? 1900 : 2200;
			this.taskHideTimers.set(
				id,
				setTimeout(() => {
					this.taskHideTimers.delete(id);
					this.tasks.delete(id);
					if (collapseAfter) {
						this.setCapsuleCollapsed(true);
					}
					this.renderTopTask();
				}, ms)
			);
		}
		this.renderTopTask();
	}

	/**
	 * 成功提示统一走胶囊: a transient success flash (copied / saved / cache
	 * cleared) shown IN the single capsule — there is no separate bottom toast
	 * anymore. It rides the task queue as a short-lived 'notice' so it routes to
	 * the visible surface and auto-clears back to whatever was underneath.
	 */
	private flashNotice(message: string): void {
		if (this.destroyed) {
			return; // a promise resolving after teardown must not spawn a zombie toast
		}
		this.setTask('flash', {
			phase: 'notice',
			message,
			currentPage: adapter.getCurrentPageIndex(this.reader) + 1,
			totalPages: adapter.getPageCount(this.reader),
			segTotal: 0,
			segTranslated: 0,
			segPlaced: 0,
			kept: 0
		});
	}

	/**
	 * Show the highest-priority live task in the visible surface's capsule. When
	 * NO task is live the capsule does not disappear — it settles into a
	 * persistent idle ring (✓ if this page is translated, ↻ 刷新本页 if not), so
	 * the shrunk ring is always available bottom-right in both translation modes.
	 * 原文 mode shows nothing (there is no translation to refresh there).
	 */
	private renderTopTask(): void {
		let best: OverlayProgress | null = null;
		let bestScore = -1;
		let bestId: string | null = null;
		for (const [id, m] of this.tasks) {
			const score = taskPriority(m);
			if (score > bestScore) {
				bestScore = score;
				best = m;
				bestId = id;
			}
		}
		this.topTaskId = bestId;
		const current = best ?? this.idleCapsuleState();
		switch (this.viewMode) {
			case 'overlay':
				this.overlay?.setProgress(current);
				this.pane?.setProgress(null);
				break;
			case 'split':
				this.pane?.setProgress(current);
				this.overlay?.setProgress(null);
				break;
			case 'original':
				this.overlay?.setProgress(null);
				this.pane?.setProgress(null);
				break;
		}
	}

	/** The persistent resting model: reflects whether THIS page is translated. */
	private idleCapsuleState(): OverlayProgress {
		const pageIndex = adapter.getCurrentPageIndex(this.reader);
		const stats = this.placementStats.get(pageIndex);
		return idleProgressFor(
			pageIndex + 1,
			adapter.getPageCount(this.reader),
			this.translatedPages.has(pageIndex),
			stats ? placementTally(stats) : undefined,
			this.pageNote(pageIndex).note
		);
	}

	/** Shared collapsed state → mirror onto BOTH surfaces' capsules. */
	private setCapsuleCollapsed(collapsed: boolean): void {
		this.capsuleCollapsed = collapsed;
		this.syncCapsuleCollapsedState();
	}

	private syncCapsuleCollapsedState(): void {
		this.overlay?.setCollapsed(this.capsuleCollapsed);
		this.pane?.setCollapsed(this.capsuleCollapsed);
	}

	/** Capsule × on a persistent state — drop the task it belongs to. */
	private dismissTopTask(): void {
		if (this.topTaskId) {
			this.setTask(this.topTaskId, null);
		}
	}

	/**
	 * 「查看保留原文」: jump to and flash the segments a page kept in the source
	 * language because their translation could not be placed. The segments live
	 * in the strict-page element recorded by reportPlacement (works whether that
	 * element sits in the on-PDF overlay or in the 对照 pane). When that element
	 * is gone (page re-rendered), fall back to asking the pane to locate the
	 * kept blocks on the same page.
	 */
	private viewKeptOriginal(): void {
		const target = this.lastPartial;
		const topPage = this.topTaskId ? this.tasks.get(this.topTaskId)?.currentPage : undefined;
		const pageIndex = topPage ? topPage - 1 : adapter.getCurrentPageIndex(this.reader);
		const state = this.manager?.getPageState(pageIndex);
		const failures = this.abandonedBlocks.get(pageIndex) ?? [];
		const rows = failures.flatMap(f => {
			const id = f.id.replace(/::p\d+$/, '');
			const b = state?.blocks.find(b => b.id === id), t = state?.translations.get(id);
			return b && t && f.reason !== 'echo' ? [{ source: b.sourceText, translation: t, reason: f.reason }] : [];
		});
		const doc = this.getMainWindow()?.document;
		if (doc && showUnplacedTranslations(doc, rows, pageIndex + 1)) return;
		// Bring the PDF (and thus any on-page overlay) to the right page first.
		adapter.navigateToPage(this.reader, pageIndex);
		if (target?.pageIndex === pageIndex && target.element.isConnected) {
			const boxes = Array.from(target.element.querySelectorAll('[data-pm-unfit="true"]')) as HTMLElement[];
			// P2-19 (2.0.5): unfit 节点是 visibility:hidden 的译文 div,直接
			// 描边看不见 —— 改为按其几何画独立的可见标记层 (flashKeptIndicator)。
			// 只有**确实闪出了**至少一个标记才算完成;找到节点但一个都画不出
			// (旧代码在这种情况下也 return,把回退路径整个屏蔽)则继续走 pane。
			let flashed = 0;
			for (const box of boxes) {
				if (flashKeptIndicator(box)) {
					flashed++;
				}
			}
			if (flashed > 0) {
				boxes[0]?.scrollIntoView({ block: 'center' });
			}
		}
		// 3.0.0「查看完整译文」:保留原文的段落,译文并没有丢 —— 文章流视图
		// (translationPane 的 'article')是完整的、从不裁剪。定位闪烁之后,把面板切到
		// 文章流并滚到这一页,用户直接读译文,而不是只看到"哪里没放下"。
		// 覆盖模式下面板 display:none (2.0.10, 审核 P3),先切到左右对照。
		if (this.viewMode === 'overlay') {
			this.setViewMode('split');
		}
		// 3.0.2: 不写偏好 —— 这是一次"去看译文",不是用户改了默认视图;
		// 工具条上的视图按钮 / 「更多」菜单随时能切回整页对照。
		this.applyPaneViewKind('article', { persist: false, pageIndex });
	}

	/**
	 * 切换面板视图 (3.0.2)。`pane.setViewKind` 只换壳:它清空文章流的每一节、
	 * 清空页槽,然后**等** `renderPage` 再送状态进来。整页对照有 `initPageList`
	 * 自己把槽建回来;文章流没有 —— 3.0.0 的「查看译文」切过去之后什么都不送,
	 * 右侧就一直空白(用户截图)。这里把已有的每页状态重新喂一遍,和
	 * applyOverlay 对覆盖层做的一样;然后滚到要看的页。
	 */
	private applyPaneViewKind(kind: 'page' | 'article', opts: { persist: boolean; pageIndex?: number }): void {
		if (opts.persist) {
			setPref('paneView', kind);
		}
		if (!this.pane) {
			return;
		}
		const changed = this.pane.getViewKind() !== kind;
		this.pane.setViewKind(kind);
		if (kind === 'article' && changed) {
			const count = adapter.getPageCount(this.reader);
			for (let p = 0; p < Math.max(count, 1); p++) {
				const state = this.manager?.getPageState(p);
				if (state && state.blocks.length) {
					this.pane.renderPage(state);
				}
			}
		}
		const target = opts.pageIndex ?? adapter.getCurrentPageIndex(this.reader);
		this.pane.scrollToPage(target);
	}

	/** 主窗口不可见(最小化/被遮挡切走)—— 不可见即停 (2.2.9, item1)。 */
	private isWindowHidden(): boolean {
		try {
			return this.getMainWindow()?.document?.hidden === true;
		}
		catch {
			return false;
		}
	}

	/**
	 * 当前页同步:页变化 → 翻译优先级/面板/胶囊跟进。事件驱动为主
	 * (updateviewarea 每滚动帧调用,比较廉价、幂等),兜底轮询为辅。
	 */
	private syncCurrentPage(): void {
		const page = adapter.getCurrentPageIndex(this.reader);
		if (page === this.lastPageIndex) {
			return;
		}
		this.lastPageIndex = page;
		// In 原文 mode nothing is displayed, so don't spend requests
		// translating pages the reader scrolls past.
		// quiescing 期间不入队 (P3, 2.0.10): 见 quiescing 字段注释。
		if (this.viewMode !== 'original' && !this.quiescing) {
			this.manager?.setCurrentPage(page);
		}
		this.pane?.setCurrentPage(page);
		// NO forced scrollToPage on a page change: the continuous
		// updateviewarea → setPdfScrollFraction anchor sync already keeps
		// the pane aligned to the reader's exact position. Snapping the
		// pane to the new page's TOP here is what made the right side jump
		// to the page start mid-scroll; page-change only updates the label
		// and translation priority now.
		// A translation task pinned to the page we just LEFT must not keep
		// the capsule frozen on that page's state ("正在适配排版 50%" forever
		// — the audit's stale laying-out item). Drop it; the new page's own
		// updates repopulate the capsule within one notify.
		const stale = this.tasks.get('translation');
		if (stale && stale.currentPage !== page + 1) {
			this.setTask('translation', null);
		}
		// If nothing is actively running, the resting ring must retarget
		// the new page (✓ vs ↻) instead of showing the old page's state.
		if (!this.tasks.size) {
			this.renderTopTask();
		}
	}

	/** 兜底 tick(1.5s): 内存回收 + 分栏漂移看门狗 + 页同步兜底。 */
	private pollTick(): void {
		if (this.destroyed) {
			return;
		}
		// lastPartial 滞留释放 (2.0.6, 审核 P3): 页面重渲染/卸载后其 strict
		// 元素(带整页位图 canvas,约 26 MB)已脱离文档,却被 lastPartial
		// 一直引用而无法回收。已断开就放手 ——「查看保留原文」对断开元素
		// 本来就会走 pane 回退路径,不损失功能。(放在 hidden 检查之前:
		// 后台窗口更该回收内存。)
		if (this.lastPartial && !this.lastPartial.element.isConnected) {
			this.lastPartial = null;
		}
		// 不可见即停 (2.2.9, item1): 窗口不可见时不做布局看门狗、不做页同步 ——
		// 不触发 setCurrentPage 就不会产生新的翻译/预取请求;恢复可见由
		// visibilitychange 监听立即补一拍,轮询照常兜底。
		if (this.isWindowHidden()) {
			return;
		}
		// Sidebar opened/closed/resized → re-balance the split.
		this.split?.refreshLayout();
		this.syncCurrentPage();
	}

	private startPolling(): void {
		this.pollTimer = setInterval(() => this.pollTick(), PAGE_POLL_MS);
		// 恢复可见立即补一拍(不然要等最长 1.5s 的下一次兜底 tick)。
		try {
			const doc = this.getMainWindow()?.document;
			if (doc) {
				const onVisibility = (): void => {
					if (!this.destroyed && !doc.hidden) {
						this.pollTick();
					}
				};
				doc.addEventListener('visibilitychange', onVisibility);
				this.disposeVisibility = () => {
					try {
						doc.removeEventListener('visibilitychange', onVisibility);
					}
					catch { /* window may be gone */ }
				};
			}
		}
		catch { /* visibility tracking is best-effort */ }
	}

	/**
	 * Toggle the on-page (覆盖式) translation overlay. `persist` is false when
	 * the overlay is being driven by the view mode rather than by the user's
	 * footer checkbox, so mode switching never rewrites their preference.
	 */
	private applyOverlay(enabled: boolean, persist: boolean): void {
		if (persist) {
			setPref('overlayEnabled', enabled);
		}
		this.overlay?.setEnabled(enabled);
		if (enabled) {
			// Re-feed everything already translated so it appears immediately
			const count = adapter.getPageCount(this.reader);
			for (let p = 0; p < Math.max(count, 1); p++) {
				const state = this.manager?.getPageState(p);
				if (state) {
					this.overlay?.setPageData(p, { blocks: state.blocks, translations: state.translations });
				}
			}
		}
	}

	/**
	 * Hand the pane the whole document's page boxes so it can lay out every
	 * page before anything renders. PDF.js populates its page list slightly
	 * after the reader opens, so poll briefly instead of giving up.
	 */
	private installDocumentLayout(): void {
		const trySizes = (): boolean => {
			const sizes = adapter.getAllPageSizes(this.reader);
			if (sizes?.length) {
				this.pane?.setDisplayScale(this.actualPxPerPoint());
				this.pane?.setDocumentPages(sizes);
				// Open the pane at the page the reader is on.
				this.pane?.scrollToPage(adapter.getCurrentPageIndex(this.reader));
				return true;
			}
			return false;
		};
		if (trySizes()) {
			return;
		}
		let tries = 0;
		const timer = setInterval(() => {
			if (this.destroyed || trySizes() || ++tries > 25) {
				clearInterval(timer);
			}
		}, 400);
	}

	/**
	 * Render one page into its slot: the rebuilt translated page when that
	 * page's translation is COMPLETE, the original page otherwise. Rendering
	 * goes through pdf.js core (adapter.renderPageBitmap), so any page works —
	 * not just the ones the left viewer keeps on screen.
	 */
	private async renderDocPage(pageIndex: number, slot: HTMLElement, width: number, signal?: AbortSignal): Promise<PageRenderResult> {
		// Claim this render's generation up front; any older render still in its
		// async tail will see a newer token and bow out before touching the slot.
		const token = (this.renderToken.get(pageIndex) ?? 0) + 1;
		this.renderToken.set(pageIndex, token);
		// 取消并进世代闸 (2.8.0 第一批): current() 是这条路径上**唯一**的"我还
		// 该不该动这个槽"判据 —— 把 signal 折进来,于是每一处已有的检查点
		// (每次 await 之后、每次提交 DOM 之前) 自动同时是取消检查点。
		const current = (): boolean => !this.destroyed && this.renderToken.get(pageIndex) === token && signal?.aborted !== true;
		if (!current()) {
			return false;
		}
		// The bitmap remains in the PDF's intrinsic orientation. Overlay-only
		// viewer turns happen AFTER strict fitting, so they may reuse this raster.
		// Keep exact widths: rounding could reuse a slightly different viewport
		// and leave masks out of alignment at fractional zoom levels.
		const render = await this.pageBitmap(pageIndex, width, current);
		if (render === 'stale') {
			return false;
		}
		if (!render || this.destroyed) {
			return false;
		}
		const fit = width / render.viewportWidth;
		const applyFit = (el: HTMLElement): HTMLElement => {
			if (Math.abs(fit - 1) > 0.01) {
				el.style.transformOrigin = 'top left';
				el.style.transform = `scale(${fit.toFixed(4)})`;
			}
			return el;
		};
		const doc = slot.ownerDocument!;
		const state = await this.manager?.restoreForDisplay(pageIndex);
		if (!current()) return false;
		// 扫描/纯图页提示 (BabelDOC detect_scanned_file 思想的用户侧一半):
		// 提取干净地得到 0 块时,这页不是"翻译失败"而是"没有可译文本"——
		// 明说一次,免得用户对着原样页面点圆环等翻译。每页只提示一次。
		if (
			state && state.status === 'done' && !state.blocks.length
			&& pageIndex === adapter.getCurrentPageIndex(this.reader)
			&& !this.scannedNoticeShown.has(pageIndex)
		) {
			this.scannedNoticeShown.add(pageIndex);
			this.flashNotice(getString('papermirror-notice-no-text', { page: pageIndex + 1 }));
		}
		// 增量显示 (2.7.10): 途中也可以重建 —— 已到的块画译文,没到的保持原文。
		// 但半成品页**不**做压缩重试、不报排版统计、不弹排版失败提示: 那些都是
		// 对"这页最终结果"的判断,对着一个还在长的页面做只会白花请求、误报数字。
		const partial =
			!!(state && (state.status === 'translating' || state.status === 'idle' || state.status === 'extracting') && state.blocks.length &&
				state.translations.size);
		if (state && (state.status === 'done' || partial) && state.blocks.length) {
			// Real image boundaries (operator list) — fetched once per page and
			// cached for the document's lifetime; null = fall back to the grid.
			if (!this.imageRects.has(pageIndex)) {
				const rects = await adapter.getImageRectsPdf(this.reader, pageIndex);
				if (!current()) {
					return false;
				}
				this.imageRects.set(pageIndex, rects);
			}
			// STRICT in-place replacement: the page keeps its exact original
			// size and geometry. A translation that cannot fit its source
			// rectangle triggers up to two budgeted compress-and-retry rounds
			// (the manager's update re-renders this slot); after that the
			// block REVERTS to the original text — never clipped or moved.
			// A geometry exception in the builder must DEGRADE, not freeze: an
			// uncaught throw here left the capsule at "排版 0/N" forever while the
			// page stayed English (1.0.3 表格页卡死). Fall back to the original
			// page and clear the stuck layout task instead.
			let built: ReturnType<typeof buildStrictPage> | null = null;
			try {
				built = buildStrictPage(doc, {
					blocks: state.blocks,
					// 5.2: layout-compressed texts show here only; the key stays the full text's.
					translations: displayTranslations(state),
					contentKey: pageContentKey(state.blocks, state.translations),
					pageIndex,
					render,
					imageRectsPdf: this.imageRects.get(pageIndex) ?? undefined,
					noTranslate: readNoTranslateList(),
					final: !partial
				});
			}
			catch (e) {
				if (partial) {
					// 半成品重建失败无所谓: 保持原文,译完那一趟还会再来一次。
					logger.debug(MODULE, `partial buildStrictPage failed on page ${pageIndex + 1}`, e);
					return false;
				}
				logger.error(MODULE, `buildStrictPage threw on page ${pageIndex + 1}; showing original`, e);
				this.setTask('translation', null);
				// 每页只提示一次 (2.5.2): 这条路径现在会被自动重试,若每次都弹
				// 提示,一页确定性失败就要连刷三条。
				if (!this.strictFailNoticeShown.has(pageIndex)) {
					this.strictFailNoticeShown.add(pageIndex);
					this.flashNotice(getString('papermirror-notice-layout-failed', { page: pageIndex + 1 }));
				}
			}
			if (built) {
				if (!current()) {
					return false;
				}
				if (!current()) {
					return false; // 取消后绝不提交 DOM
				}
				const shownAt = nowMs();
				slot.replaceChildren(applyFit(built.element));
				recordPass(built.element, 'show', shownAt);
				if (this.lastBitmapRender) {
					// Wall time of the pdf.js render (async; not one task) — to line stalls up with it.
					recordPass(built.element, 'bitmap', 0, 0, this.lastBitmapRender.ms, this.lastBitmapRender.at);
					this.lastBitmapRender = null;
				}
				const element = built.element;
				// Measure-before-commit: fitting blocks are revealed only on the
				// FINAL (fonts-settled) pass; unfit blocks stay showing the
				// original and are resolved without ever being shown-then-hidden.
				settleStrictPage(element, (unfit: UnfitBlock[], final: boolean) => {
					if (!current() || !final) {
						return;
					}
					if (partial) {
						// 半成品页仍然要过**几何审计** (2.8.2 第三批): 墨迹闸与
						// 跨块碰撞检查是"这一块能不能显示"的判据,对半成品页同样
						// 成立 —— 违例的块由审计回退,绝不带着叠印显示出去。
						// 跳过的只有两件事: 压缩重试(对着还在长的页面重试会白花
						// 请求)与统计入账(会把半成品的数字当成终值报上去)。
						this.auditPartialGeometry(pageIndex, element);
						return;
					}
					if (!unfit.length) {
						this.reportPlacement(pageIndex, element);
						return;
					}
					this.resolveStrictUnfit(pageIndex, element, unfit, token);
				});
				const wiredAt = nowMs();
				this.wireBlockInteractions(built.element, slot, state, pageIndex);
				recordPass(built.element, 'wire', wiredAt);
				return partial ? 'partial' : 'translated';
			}
		}
		// 画原文兜底。但「这页本来就没有译文」和「这页有译文、只是这一趟没重建
		// 出来」是两回事 (2.5.2): 后者必须让面板知道可以再试,否则一次偶发失败
		// 就把该页整个会话钉死在英文 —— 用户看到的正是"往回翻译文消失"。
		const degraded = !!(state && state.status === 'done' && state.blocks.length);
		if (!current()) {
			return false; // 取消后绝不提交 DOM
		}
		slot.replaceChildren(applyFit(buildOriginalPage(doc, render)));
		return degraded ? 'degraded' : 'original';
	}

	/**
	 * renderDocPage 拆出: 取这一页的底图。优先用本会话缓存的独立 raster(按页、宽度、
	 * 固有旋转区分),否则让内核渲染;内核不可用时退回复制左侧视图的画布。
	 * 'stale' 表示渲染期间这一趟已被更新的渲染或取消取代。
	 */
	private async pageBitmap(pageIndex: number, width: number, current: () => boolean): Promise<adapter.PageRender | null | 'stale'> {
		const intrinsicRotation = adapter.getPageIntrinsicRotation(this.reader, pageIndex);
		const bitmapKey = `${pageIndex}@${width}#${intrinsicRotation}`;
		let render = this.baseBitmaps.get(bitmapKey) ?? null;
		if (!render) {
			// Supersample within a fixed pixel budget: sharp text without letting a
			// tall page allocate an enormous canvas.
			const oversample = Math.max(1, Math.min(1.8, Math.sqrt(3_200_000 / Math.max(1, width * width * 1.4))));
			const renderAt = nowMs();
			render = await adapter.renderPageBitmap(this.reader, pageIndex, width, oversample);
			this.lastBitmapRender = { ms: nowMs() - renderAt, at: Date.now() };
			if (!current()) {
				return 'stale';
			}
			if (render) {
				this.baseBitmaps.set(bitmapKey, render); // 只缓存独立 raster
			}
		}
		if (!render) {
			// Core rendering unavailable (compartment quirk, worker busy):
			// fall back to copying the LEFT viewer's canvas. It only exists for
			// pages near the left viewport, and comes at the left zoom rather
			// than the pane width — the element is scaled to fit below. 不缓存
			// (它是左视图 live canvas、宽度/缩放都不对,复用会错位)。
			render = adapter.getPageRender(this.reader, pageIndex);
		}
		return render;
	}

	/** renderDocPage 拆出: 译文块的单击(聚焦)、双击(深度讲解)、右键(重译此段)。 */
	private wireBlockInteractions(element: HTMLElement, slot: HTMLElement, state: PageTranslationState, pageIndex: number): void {
		// A single click on translated text must be INERT reading behaviour:
		// it only moves the focus highlight. The old handler ran 深度讲解 +
		// a scroll-to-top + a PDF navigation on every innocent click — the
		// reader clicked a paragraph and the whole layout convulsed.
		// 深度讲解 is now a deliberate DOUBLE-click.
		for (const node of Array.from(element.querySelectorAll('[data-pm-block]'))) {
			const focusBlock = (): void => {
				const scope = slot.closest('.pm-scroll') ?? element;
				for (const other of Array.from(scope.querySelectorAll('.pm-repage-block.pm-focused'))) {
					other.classList.remove('pm-focused');
				}
				node.classList.add('pm-focused');
			};
			node.addEventListener('click', focusBlock);
			node.addEventListener('dblclick', () => {
				focusBlock();
				const id = node.getAttribute('data-pm-block');
				const block = state.blocks.find(b => b.id === id) ?? state.blocks.find(b => b.id === id?.replace(/::p\d+$/, ''));
				if (block?.sourceText.trim()) void this.explainSelection(block.sourceText);
			});
			// 右键 = 重译此段 (单段 replay, 参照 retain-pdf item replay):
			// one foreground request for exactly this block, keep-origin
			// and 止损 cleared so the retry is real.
			node.addEventListener('contextmenu', (event) => {
				event.preventDefault();
				event.stopPropagation();
				focusBlock();
				const id = node.getAttribute('data-pm-block')?.split('::')[0]; // 段落拆分块 id 形如 <region>::pN,取区域 id
				if (!id || !this.manager) {
					return;
				}
				node.classList.add('pm-retranslating');
				this.flashNotice(getString('papermirror-notice-retranslating-block'));
				void this.manager.retranslateBlock(pageIndex, id).then((ok) => {
					node.classList.remove('pm-retranslating');
					// Neutral failure text: a scroll-cancel and a rejected response
					// look the same from here — don't claim a reason we don't know.
					this.flashNotice(ok ? getString('papermirror-notice-block-retranslated') : getString('papermirror-notice-block-retranslate-incomplete'));
				});
			});
		}
	}

	/**
	 * Resolve blocks whose translation did not fit their fixed rectangle,
	 * WITHOUT ever having shown them translated (the strict renderer keeps them
	 * hidden with the original text visible until they are accepted). Order:
	 *   1. budget-capable engine, rounds left → a compressed retry, applied in
	 *      place; blocks that then fit are revealed, the rest recurse;
	 *   2. otherwise → one bounded font shrink;
	 *   3. still won't fit → abandon (the original simply stays).
	 * `token` ties every async step to the render that started it: a newer
	 * render for this page makes this one bow out.
	 */
	private resolveStrictUnfit(pageIndex: number, element: HTMLElement, unfit: UnfitBlock[], token: number, unchanged?: ReadonlySet<string>): void {
		// 5.4: the expand and shrink passes run in time slices (one paragraph at a
		// time, yielding about every 40 ms) instead of one long main-thread task;
		// on device they took 100–800 ms each. Runs for one page element are
		// queued so two never interleave on the same element.
		const previous = this.placementRuns.get(element) ?? Promise.resolve();
		const run = previous.then(() => this.resolveStrictUnfitSliced(pageIndex, element, unfit, token, unchanged)).catch((e) => {
			logger.debug(MODULE, `placement resolve failed on page ${pageIndex + 1} (ignored)`, e);
		});
		this.placementRuns.set(element, run);
	}

	private async resolveStrictUnfitSliced(
		pageIndex: number,
		element: HTMLElement,
		unfit: UnfitBlock[],
		token: number,
		unchanged?: ReadonlySet<string>
	): Promise<void> {
		const live = (): boolean => !this.destroyed && element.isConnected && this.renderToken.get(pageIndex) === token;
		if (!live() || !unfit.length) {
			return;
		}
		const slices = { live, yieldNow: () => yieldToWindow(element.ownerDocument?.defaultView) };
		// (0) 无损空白扩边优先 (2.2.2, 计划 第三批 item3): 在缩写/缩字之前,先把靠
		// 邻近安全空白就能放下的块无损救回 —— 不牺牲译文、不费一次 API。仍不适配
		// 的块才进入后续的「压缩→缩字→保留原文」。扩边幂等(已提交块跳过),
		// 递归回来时会对压缩后的更短文本再扩一次。
		// 5.4: a block whose text did not change since its last attempt (its
		// compress round brought nothing back) is not measured again: it already
		// failed expansion and shrinking under the same constraints, and blocks
		// committed since then only take space away.
		const stillAfterExpand = new Set<string>();
		if (
			!await sliceEach(unfit, (u) => {
				if (unchanged?.has(u.id)) stillAfterExpand.add(u.id);
				else for (const id of expandStrictBlocks(element, [u.id])) stillAfterExpand.add(id);
			}, slices)
		) return;
		const remaining = unfit.filter(u => stillAfterExpand.has(u.id));
		if (!remaining.length) {
			this.reportPlacement(pageIndex, element);
			return;
		}
		const stillAfterShrink: string[] = [];
		if (
			!await sliceEach(remaining, (u) => {
				if (unchanged?.has(u.id)) stillAfterShrink.push(u.id);
				else stillAfterShrink.push(...shrinkStrictBlocks(element, [u.id]));
			}, slices)
		) return;
		const budgetCapable = supportsCharBudget(getProvider(this.providerForPage(pageIndex)));
		// 5.2: shrink first (keeps every word); compress only what shrinking cannot fit.
		const plan = planStrictRetry(remaining, {
			shrink: () => stillAfterShrink, // measured above, in slices
			roundsFor: id => this.compressRounds.get(id) ?? 0,
			maxRounds: 2,
			budgetCapable
		});

		// Blocks with no fit and no (more) budgeted retry keep the original.
		if (plan.revert.length) {
			revertStrictBlocks(element, plan.revert);
			logger.info(MODULE, `page ${pageIndex + 1}: ${plan.revert.length} block(s) kept original (no fit within fixed geometry)`);
		}

		// (1): budgeted compress for the rest — at most one page-level request
		// in flight, patched into the live page (no full re-render).
		const compressPending = this.ledger.isCompressPending(pageIndex);
		if (!plan.compress.length || compressPending || !this.manager) {
			// shrink-only 路径此前静默结束,页面的最终清点从未发生(1.1.0
			// 顺手补上的诚实计数缺口)——几何复核与 tally 都挂在 reportPlacement。
			if (!plan.compress.length && !compressPending) {
				this.reportPlacement(pageIndex, element);
			}
			// 丢失唤醒补接力 (2.0.9, 审核 P2-10): 被在飞压缩挡回的渲染记下
			// 待办,压缩 finally 里续跑 —— 否则这次渲染的未适配块永远无人处理。
			else if (plan.compress.length && compressPending) {
				this.ledger.deferRender(pageIndex, { element, unfit: remaining, token });
			}
			// 5.0 (联网校验 3064/3384: 胶囊停在「正在适配 · 排版 0/N」): 这一趟只剩
			// 缩字/保留原文、却撞上一个属于旧渲染的在飞压缩 —— 两条分支都不成立,
			// 最终清点无人执行。登记一个空待办,压缩收尾时替这次渲染做清点。
			else if (compressPending) {
				this.ledger.deferRender(pageIndex, { element, unfit: [], token });
			}
			return;
		}
		this.runStrictCompress(pageIndex, element, remaining.filter(u => plan.compress.includes(u.id)), plan.compress, token, live, this.manager);
	}

	/**
	 * resolveStrictUnfit 拆出: 对这些块发一次页级压缩重译(同页最多一个在飞),
	 * 结果就地套用;仍放不下的进入下一轮,全部处理完做最终清点。
	 */
	private runStrictCompress(
		pageIndex: number,
		element: HTMLElement,
		remaining: UnfitBlock[],
		compressIds: string[],
		token: number,
		live: () => boolean,
		manager: TranslationManager
	): void {
		const generation = this.ledger.beginCompress(pageIndex);
		if (!generation) return; // resolveStrictUnfit already checked; defensive
		// A render turned away during the previous round (released early to let
		// this round start) joins this round instead of being lost.
		this.ledger.adoptCarried(pageIndex);
		for (const id of compressIds) {
			this.compressRounds.set(id, (this.compressRounds.get(id) ?? 0) + 1);
		}
		const entries = remaining.filter(u => compressIds.includes(u.id));
		const compressAt = nowMs();
		const compressing = manager.compressBlocks(pageIndex, entries);
		recordPass(element, 'compressStart', compressAt, entries.length);
		void compressing.then((accepted) => {
			if (!live()) {
				// 注意: compressPending 的清理在下面的 finally,不在这里 ——
				// 这条早退路径此前不清理,而 catch 分支清理,那个不对称正是
				// 缺陷本身 (审核 P1-6)。压缩请求可飞行 120 s,期间只要该页
				// 被重渲染或滚出可视区(releaseFarSlots / relayoutSlots),
				// live() 即为假,pageIndex 就永久留在 compressPending 里。
				// 此后该页任何渲染都被 resolveStrictUnfit 的入口闸挡回,且
				// 「无压缩计划」那条分支也因同一个标记恒假 —— reportPlacement
				// 永不执行: 几何复核不跑、tally 不产出、胶囊停在「正在适配
				// 排版」、未适配块永远显示英文且不计入 kept。只有手动
				// 「刷新本页」能恢复。
				return;
			}
			// Apply shorter retries in place; whatever still overflows (plus
			// any block the service failed to shorten) goes round again.
			const stillUnfit = applyCompressedStrict(element, accepted);
			const noProgress = entries.filter(e => !accepted.has(e.id));
			const next = [...stillUnfit, ...noProgress.filter(e => !stillUnfit.some(s => s.id === e.id))];
			// 5.4: these came back with no new text — nothing to re-measure.
			const unchanged = new Set(noProgress.filter(e => !stillUnfit.some(s => s.id === e.id)).map(e => e.id));
			// 这处 delete 必须留在递归调用之前,不能只靠下面的 finally ——
			// finally 在 then 体跑完之后才执行,而 resolveStrictUnfit 的入口
			// 就查 compressPending,届时下一轮会被自己挡回。
			this.ledger.releaseCompress(pageIndex, generation);
			if (next.length) {
				this.resolveStrictUnfit(pageIndex, element, next, token, unchanged);
			}
			else {
				this.reportPlacement(pageIndex, element);
			}
		}).catch(() => {
			// 压缩请求异常退出也必须走一次最终清点 (1.2.2, 审核项): 否则
			// 几何复核与 placement tally 永不发生,胶囊停在「排版中」。
			// (清理交给 finally。)
			if (live()) {
				this.reportPlacement(pageIndex, element);
			}
		}).finally(() => {
			// 兜底清理 (审核 P1-6): 无论 then 早退、then 正常、还是 catch,
			// 这个标记都必须落地清除。Set.delete 幂等,与上面 then 里那次
			// 提前清除并存无害。
			// 5.0: release only THIS generation. Before, this delete also wiped the
			// flag of a round that the then-branch had just started, so a third
			// render could start a concurrent compress for the same page.
			// P2-10 (2.0.9): 压缩期间被挡回的最新渲染在这里接力 —— 旧 token
			// 由 resolveStrictUnfit 自己的 live() 拦截,无需在此判活。若下一轮已
			// 经开始,被挡回的渲染已交给它(adoptCarried),这里拿到的是 null。
			const blocked = this.ledger.endCompress(pageIndex, generation) ?? this.ledger.takeCarried(pageIndex);
			if (blocked) {
				if (!this.destroyed && blocked.unfit.length) {
					this.resolveStrictUnfit(pageIndex, blocked.element, blocked.unfit, blocked.token);
				}
				else if (!this.destroyed && blocked.element.isConnected && this.renderToken.get(pageIndex) === blocked.token) {
					this.reportPlacement(pageIndex, blocked.element);
				}
			}
		});
	}

	/**
	 * Honest placement accounting (#6): after a page settles, log the full
	 * tally and — if any block could NOT be shown translated — surface a
	 * non-blocking note rather than silently leaving English on the page.
	 * "Translation complete" and "every block placed" are now distinct: the
	 * text was translated; some rectangles are mathematically too small for it.
	 */
	/**
	 * 半成品页的几何审计 (2.8.2 第三批): 只跑审计本身(违例块回退/保留原文),
	 * **不**写 geometryAudits —— 半成品的数字不该进诊断,终版渲染会写真的那份。
	 */
	private auditPartialGeometry(pageIndex: number, element: HTMLElement): void {
		try {
			auditStrictGeometry(element);
		}
		catch (e) {
			logger.debug(MODULE, `partial geometry audit failed on page ${pageIndex + 1} (ignored)`, e);
		}
	}

	private reportPlacement(pageIndex: number, element: HTMLElement): void {
		const state = this.manager?.getPageState(pageIndex);
		if (!state || element.getAttribute('data-pm-content-key') !== pageContentKey(state.blocks, state.translations)) return;
		this.placementKeys.set(pageIndex, pageContentKey(state.blocks, state.translations));
		this.placementProbe.delete(pageIndex);

		const reportAt = nowMs();
		this.auditFinalGeometry(pageIndex, element);
		const s = strictPageStats(element);
		if (!s) {
			return;
		}
		this.placementStats.set(pageIndex, s); // P3 (2.0.10): 供诊断导出
		this.collectPlacementDiagnostics(pageIndex, element);
		recordPass(element, 'report', reportAt);
		const archiveAt = nowMs();
		this.archivePage(state, true);
		recordPass(element, 'archive', archiveAt);
		logger.info(
			MODULE,
			`page ${pageIndex + 1} placement: ${s.committed}/${s.replaceable} shown, `
				+ `${s.abandoned} won't fit, ${s.untranslated} untranslated, `
				+ `${s.tableFailed} table-failed, ${s.tableIntentional} table-kept, `
				+ `${s.imageExcluded} on images, ${s.tooSmall} too small`
		);
		if (this.destroyed) {
			return;
		}
		// ONE consistent 口径, no double counting: `committed` ALREADY includes the
		// table text cells that were placed (they are items like any block), so
		// `placed` is just `committed`. Failures that must count as kept: blocks
		// that wouldn't fit (abandoned), blocks the service didn't translate
		// (untranslated), and table cells that failed to translate/place
		// (tableFailed). Intentionally-original content (data cells, figures,
		// metadata, tiny fragments) is neither placed nor a failure.
		const { placed, kept, segTotal, phase } = placementTally(s);
		// 记账先于「仅当前页」早退 (2.0.9, 审核 P2-11): 预取页(±1~2 页)在
		// 视口缓冲内 settle 时通常不是当前页 —— 旧实现连 translatedPages 与
		// lastPartial 一起跳过: 用户随后滚到该页,槽位已渲染不再触发 settle,
		// 常驻圆环显示「点击翻译本页」而该页实际已翻完;「查看保留原文」的
		// 直达定位也失效。胶囊推送(下方)仍只对当前页。
		// This page has now been translated → the idle ring shows ✓ (not ↻) for it.
		this.translatedPages.add(pageIndex);
		// Remember where the kept-original segments live so 「查看保留原文」can
		// jump straight to them; clear it once the page places everything.
		if (kept > 0) {
			this.lastPartial = { pageIndex, element };
		}
		else if (this.lastPartial?.pageIndex === pageIndex) {
			this.lastPartial = null;
		}
		if (pageIndex !== adapter.getCurrentPageIndex(this.reader)) {
			return; // only annotate (capsule) the page the reader is actually on
		}
		this.pushOverlayProgress({
			phase,
			currentPage: pageIndex + 1,
			totalPages: adapter.getPageCount(this.reader),
			segTotal,
			segTranslated: segTotal, // translation itself is complete at this point
			segPlaced: placed,
			kept,
			...this.pageNote(pageIndex)
		});
	}

	/** 5.0: a rotated table is kept original by policy — say so instead of silently skipping it. */
	private pageNote(pageIndex: number): { note?: string } {
		return this.extractor.hasRotatedTable(pageIndex) ? { note: rotatedTableNote() } : {};
	}

	/** reportPlacement 拆出: 终版几何安全复核(违例块回退或保留原文),必须先于取数。 */
	private auditFinalGeometry(pageIndex: number, element: HTMLElement): void {
		// 几何安全复核 (1.1.0 目标架构第 5 步): FINAL 状态下审计一次;违例的
		// 块回退扩展/缩字重试,仍不适配则保留原文——处置结果反映进随后的
		// stats/tally,所以必须先审计后取数。
		try {
			const audit = auditStrictGeometry(element);
			if (audit) {
				this.geometryAudits.set(pageIndex, audit);
			}
			if (audit && audit.violations > 0) {
				logger.info(
					MODULE,
					`page ${pageIndex + 1} geometry audit: ${audit.violations} violation(s) → `
						+ `${audit.adjusted} re-fit within original box, ${audit.reverted} kept original`
				);
			}
		}
		catch (e) {
			logger.warn(MODULE, `geometry audit failed on page ${pageIndex + 1} (ignored)`, e);
		}
	}

	/** reportPlacement 拆出: 收放弃清单与轻量排版探针,供诊断导出。 */
	private collectPlacementDiagnostics(pageIndex: number, element: HTMLElement): void {
		// 放弃清单 (2.7.0): 不采样像素、零成本,无论是否开调试日志都收。
		try {
			const abandoned = strictAbandonedBlocks(element);
			if (abandoned) {
				this.abandonedBlocks.set(pageIndex, abandoned);
			}
		}
		catch (e) {
			logger.debug(MODULE, `abandoned list failed on page ${pageIndex + 1} (ignored)`, e);
		}
		// Always archive lightweight placement measurements. Pixel sampling is
		// still debug-only; bitmapSampled=false distinguishes omitted samples.
		// 5.4: the pixel-sampling probe took 250–800 ms in one task on device; it
		// now runs afterwards in slices and replaces the light probe when done.
		try {
			const probe = probeStrictPlacement(element, false);
			if (probe) this.placementProbe.set(pageIndex, probe);
		}
		catch (e) {
			logger.debug(MODULE, `placement probe failed on page ${pageIndex + 1} (ignored)`, e);
		}
		if (getPref<boolean>('debugLogging', false)) void this.samplePlacementPixels(pageIndex, element);
	}

	/** 5.4: the debug pixel probe, one block at a time; dropped if the page changed meanwhile. */
	private async samplePlacementPixels(pageIndex: number, element: HTMLElement): Promise<void> {
		const key = this.placementKeys.get(pageIndex);
		const live = (): boolean => !this.destroyed && element.isConnected && this.placementKeys.get(pageIndex) === key;
		const rows: import('../ui/strictPageReplacement').StrictProbeRow[] = [];
		try {
			const done = await sliceEach(strictItemIds(element), (id) => {
				rows.push(...(probeStrictPlacement(element, true, new Set([id])) ?? []));
			}, { live, yieldNow: () => yieldToWindow(element.ownerDocument?.defaultView) });
			if (!done) return;
			this.placementProbe.set(pageIndex, rows);
			const state = this.manager?.getPageState(pageIndex);
			const archiveAt = nowMs();
			if (state) this.archivePage(state, true);
			recordPass(element, 'archive2', archiveAt);
		}
		catch (e) {
			logger.debug(MODULE, `placement pixel probe failed on page ${pageIndex + 1} (ignored)`, e);
		}
	}

	/**
	 * Something went wrong while opening: show it where the reader is looking
	 * instead of disappearing. Both surfaces get the message, because which one
	 * is visible depends on the mode that failed to apply.
	 */
	showOpenFailure(error: unknown): void {
		const message = error instanceof Error ? error.message : String(error);
		this.split?.setPaneVisible(true);
		this.pushFailure(message);
	}

	/** 悬停看原文 on/off, from the toolbar menu. */
	setPeekOnHover(enabled: boolean): void {
		this.overlay?.setPeekOnHover(enabled);
	}

	/** 仅译文 ⇄ 原文淡化, from the toolbar menu. */
	setOverlayDisplayMode(mode: OverlayDisplayMode): void {
		this.overlay?.setDisplayMode(mode);
	}

	getViewMode(): ViewMode {
		return this.viewMode;
	}

	/** 工具栏三态切换: 原文 | 覆盖翻译 | 左右对照. */
	setViewMode(mode: ViewMode): void {
		if (this.destroyed || this.viewMode === mode) {
			return;
		}
		this.viewMode = mode;
		setPref('viewMode', mode);
		this.applyViewMode();
		if (mode !== 'original' && getPref<boolean>('privacyNoticeAccepted', false)) {
			this.startTranslating();
			// Catch up on the page the reader is on now, since 原文 mode paused
			// page tracking.
			this.lastPageIndex = adapter.getCurrentPageIndex(this.reader);
			this.manager?.setCurrentPage(this.lastPageIndex);
		}
		this.onViewModeChanged?.(mode);
	}

	/** Push the current mode onto the split view and the overlay. */
	private applyViewMode(): void {
		if (this.pane && this.split) {
			this.pane.setExplanationHost(this.viewMode === 'split' ? this.split.paneHost : this.split.explanationHost);
		}
		// Until the privacy notice is accepted the pane must stay visible —
		// that is where the notice is shown.
		if (!getPref<boolean>('privacyNoticeAccepted', false)) {
			this.split?.setPaneVisible(true);
			this.applyOverlay(false, false);
			return;
		}
		switch (this.viewMode) {
			case 'original':
				this.split?.setPaneVisible(false);
				this.pane?.setSurfaceActive(false);
				this.applyOverlay(false, false);
				break;
			case 'overlay':
				this.split?.setPaneVisible(false);
				// 先停面板的泵,再开覆盖层 (3.1.0):两者共用渲染世代,不能同时泵同一页。
				this.pane?.setSurfaceActive(false);
				this.applyOverlay(true, false);
				break;
			case 'split':
				this.split?.setPaneVisible(true);
				this.pane?.setSurfaceActive(true);
				// 对照模式: the translation lives on the RIGHT page only. The
				// on-PDF overlay must never paint over the original on the left,
				// whatever the stored overlay preference says.
				this.applyOverlay(false, false);
				break;
		}
		// The visible surface changed → re-route the top task to its capsule and
		// clear the one that just went away, so a live task follows the mode.
		this.renderTopTask();
		// …and carry the shared collapsed state onto the now-visible surface, so
		// a capsule shrunk in one mode stays shrunk after switching modes.
		this.syncCapsuleCollapsedState();
	}

	/**
	 * Build translated/bilingual PDFs locally and import them as attachments.
	 * The current reader stays available while export runs.
	 */
	async exportTranslatedPdf(): Promise<void> {
		// 点击必须立刻可见 (2.3.8, 修「点击后没反应」): 状态胶囊在每页翻完后会
		// 自动折叠成 56px 圆环,而胶囊尊重折叠状态 —— 导出进度乃至失败信息全部
		// 渲染进一个折叠的小环里,用户看起来就是「没反应」。导出是用户显式点击
		// 的动作,启动时强制展开胶囊,并在任何 await 之前先推一条 0% 进度。
		this.setCapsuleCollapsed(false);
		if (this.exportingPdf) {
			this.pushExport('translating', { message: getString('papermirror-export-running').replace('%n%', '…') });
			return;
		}
		this.exportingPdf = true;
		this.pushExport('translating', { pct: 0, message: getString('papermirror-export-running').replace('%n%', '0') });
		const report = (pct: number): void => {
			this.pushExport('translating', { pct, message: getString('papermirror-export-running').replace('%n%', String(Math.round(pct))) });
		};
		try {
			// 条目/路径解析也在 try 里 (2.3.8): 旧版这两个 await 在 try 之外,
			// 一旦抛错整个 void 调用被静默吞掉 —— 正是「点击后没反应」的另一个洞。
			const item = adapter.getReaderItem(this.reader);
			const filePath = item ? await (item as unknown as { getFilePathAsync(): Promise<string | false> }).getFilePathAsync() : null;
			if (!item || !filePath) {
				this.pushExport('failed', { message: `${getString('papermirror-export-failed')}: ${getString('papermirror-error-pdf-missing')}` });
				return;
			}
			const bytes = new Uint8Array(await IOUtils.read(String(filePath)));
			// 导出恒走内置生成 (2.1.6): 零配置、无外部依赖、无网络面。此前的
			// 「完整 PDF 服务模式」(BabelDOC 本地 HTTP 桥接)连同其令牌/握手安全面
			// 一并移除 —— 无界面、少人用,且带来一整套本地服务攻击面。
			const { monoBytes, dualBytes } = await this.exportBuiltin(bytes, report);
			const parentID = (item as unknown as { parentItemID?: number }).parentItemID ?? undefined;
			const stem = (String(filePath).split(/[\\/]/).pop() || 'paper').replace(/\.pdf$/i, '');
			const saveOne = async (data: Uint8Array | null, suffix: string): Promise<void> => {
				if (!data) {
					return;
				}
				// 临时文件加固 (2.0.6, 审核 P3): 旧路径 `${stem}.${suffix}.pdf` 在
				// 共享 /tmp 里完全可预测 —— 共享主机上他人可预先占位/符号链接,
				// 或在删除前的窗口读取。文件名混入密码学随机成分;写入后立即
				// 收紧权限到 0600(尽力而为: 平台不支持时忽略,随机名仍是主防线)。
				const rand = (() => {
					try {
						const buf = new Uint8Array(12);
						(globalThis as { crypto?: { getRandomValues(b: Uint8Array): Uint8Array } }).crypto!.getRandomValues(buf);
						return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
					}
					catch {
						// crypto 不可用的兜底: 仍强于旧的完全固定名。
						return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
					}
				})();
				const tmp = PathUtils.join((PathUtils as unknown as { tempDir: string }).tempDir, `${stem}.${suffix}.${rand}.pdf`);
				try {
					await IOUtils.write(tmp, data);
					try {
						await (IOUtils as unknown as { setPermissions?(path: string, permissions: number): Promise<void> }).setPermissions?.(tmp, 0o600);
					}
					catch { /* 权限收紧尽力而为 */ }
					await (Zotero as unknown as {
						Attachments: { importFromFile(options: { file: string; parentItemID?: number; title?: string }): Promise<unknown> };
					}).Attachments.importFromFile({
						file: tmp,
						parentItemID: parentID,
						title: getString(suffix === 'mono' ? 'papermirror-attachment-mono' : 'papermirror-attachment-bilingual', { name: stem })
					});
				}
				finally {
					// A failed write/import can still leave a complete private PDF.
					// Clean it on every outcome, including attachment import failure.
					try {
						await IOUtils.remove(tmp, { ignoreAbsent: true });
					}
					catch { /* temp cleanup is best-effort */ }
				}
			};
			await saveOne(monoBytes, 'mono');
			await saveOne(dualBytes, 'dual');
			// Export completion is shown ONCE, in the capsule — no extra toast.
			this.pushExport('done', { message: getString('papermirror-export-done') });
		}
		catch (e) {
			const message = e instanceof PaperMirrorError ? e.message : String(e);
			logger.warn(MODULE, 'exportTranslatedPdf failed', e);
			this.setCapsuleCollapsed(false); // 失败必须可见,即使用户中途又把胶囊折叠了
			this.pushExport('failed', { message: `${getString('papermirror-export-failed')}: ${message}` });
		}
		finally {
			this.exportingPdf = false;
		}
	}

	/** PDF-export progress → the same capsule (task: export). */
	private pushExport(phase: OverlayProgress['phase'], opts?: { pct?: number; message?: string }): void {
		this.pushOverlayProgress({
			task: 'export',
			phase,
			currentPage: adapter.getCurrentPageIndex(this.reader) + 1,
			totalPages: adapter.getPageCount(this.reader),
			segTotal: 100,
			segTranslated: opts?.pct ?? 0,
			segPlaced: opts?.pct ?? 0,
			kept: 0,
			message: opts?.message
		});
	}

	/** Wait until one page's translation settles (done / error / no text). */
	private async waitForPage(pageIndex: number, timeoutMs = 300000): Promise<void> {
		const deadline = Date.now() + timeoutMs;
		await this.manager?.ensurePage(pageIndex, 5);
		for (;;) {
			const state = this.manager?.getPageState(pageIndex);
			if (!state || state.status === 'done' || state.status === 'error' || state.status === 'no-text-layer') {
				return;
			}
			if (Date.now() > deadline) {
				return;
			}
			await new Promise(resolve => setTimeout(resolve, 400));
		}
	}

	/**
	 * 内置生成 (default): translate every page through the normal pipeline
	 * (cache-aware), then write the translations back into a real PDF with the
	 * bundled builder. No external service, no Python.
	 */
	private async exportBuiltin(
		sourceBytes: Uint8Array,
		report: (pct: number) => void
	): Promise<{ monoBytes: Uint8Array | null; dualBytes: Uint8Array | null }> {
		if (!this.manager) {
			this.startTranslating();
		}
		const count = adapter.getPageCount(this.reader);
		if (count <= 0) {
			throw new PaperMirrorError('EXTRACTION_FAILED', getString('papermirror-error-page-count'), { retryable: false });
		}
		const pages = new Map<number, PageTranslationData>();
		for (let p = 0; p < count; p++) {
			await this.waitForPage(p);
			const state = this.manager?.getPageState(p);
			if (state && state.status === 'done' && state.blocks.length) {
				pages.set(p, { blocks: state.blocks, translations: state.translations });
			}
			report((p + 1) / count * 70);
		}
		if (!pages.size) {
			throw new PaperMirrorError('EXTRACTION_FAILED', getString('papermirror-error-no-page-translated'), { retryable: true });
		}
		const built = await buildTranslatedPdf(sourceBytes, pages, { dual: true, onProgress: (done, total) => report(70 + (done / total) * 28) });
		if (built.keptOriginal > 0) {
			// LO-1 (2.2.8): 放不下的块保留原文,不再涂白截断丢正文。
			logger.info(MODULE, `${built.keptOriginal} block(s) kept original in exported PDF (translation would not fit)`);
			this.flashNotice(getString('papermirror-notice-pdf-kept', { kept: built.keptOriginal }));
		}
		return { monoBytes: built.monoBytes, dualBytes: built.dualBytes };
	}

	/** Per-path text extraction report for the active page (diagnostics). */
	async diagnoseExtraction(): Promise<string> {
		const pageIndex = adapter.getCurrentPageIndex(this.reader);
		const reports = await this.extractor.diagnose(pageIndex);
		const lines = [`Page ${pageIndex + 1} extraction paths:`];
		for (const r of reports) {
			lines.push(`  ${r.ok ? 'OK  ' : 'FAIL'} ${r.path}: ${r.detail}`);
		}
		lines.push(
			reports.some(r => r.ok)
				? 'This PDF HAS a text layer — translation should work.'
				: 'No path found text on this page. If other pages work, this page is image-only.'
		);
		return lines.join('\n');
	}

	/** Coordinate self-check for the current page (diagnostics). */
	verifyOverlay(): string {
		if (!this.overlay) {
			return 'Overlay is not initialised for this tab.';
		}
		return this.overlay.verifyCoordinates(adapter.getCurrentPageIndex(this.reader));
	}

	/** Cycle 覆盖模式: 原文淡化 → 仅译文 → 悬停显示. */
	cycleOverlayMode(): OverlayDisplayMode {
		const order: OverlayDisplayMode[] = ['translation-only', 'dim-original', 'hover'];
		const current = getPref<OverlayDisplayMode>('overlayDisplayMode', 'dim-original');
		const next = order[(order.indexOf(current) + 1) % order.length]!;
		setPref('overlayDisplayMode', next);
		this.overlay?.setDisplayMode(next);
		return next;
	}

	private setSyncEnabled(enabled: boolean): void {
		if (this.sync) {
			this.sync.enabled = enabled;
		}
		setPref('syncScroll', enabled);
	}

	/**
	 * 菜单栏直接切换语言 — translations restart in the new pair; the persistent
	 * cache keeps the old entries under their own key, so switching back is
	 * instant.
	 */
	private applyLanguagePick(source: string, target: string): void {
		// 先静默 in-flight,再改配置 (审核 P1-9)。见 quiesceThenReconfigure。
		void this.quiesceThenReconfigure(() => {
			setPref('sourceLanguage', source);
			setPref('targetLanguage', target);
			this.pane?.setLanguageCodes(source, target);
			this.pane?.setLanguagePair(languageLabel(source), languageLabel(target));
		});
	}

	/** 菜单栏「翻译服务」的候选: 只含已设置的引擎(见 providerAvailability)。 */
	private providerChoicesFrom(withKey: ReadonlySet<string>): { id: string; displayName: string }[] {
		const all = listProviders();
		const ids = new Set(
			configuredProviderIds({
				providers: all.map(p => ({ id: p.id, requiresApiKey: p.requiresApiKey })),
				withKey,
				profiles: parseProviderProfiles(getPref<string>('providerProfiles', '{}')),
				current: getPref<string>('provider', 'bing-free')
			})
		);
		return all.filter(p => ids.has(p.id)).map(p => ({ id: p.id, displayName: providerDisplayName(p) }));
	}

	private async configuredProviderChoices(): Promise<{ id: string; displayName: string }[]> {
		return this.providerChoicesFrom(await providersWithSavedKeys());
	}

	/** 菜单栏直接切换翻译服务 — same restart contract as a language switch. */
	private applyProviderPick(providerId: string): void {
		// 先静默 in-flight,再改配置 (审核 P1-9)。见 quiesceThenReconfigure。
		void this.quiesceThenReconfigure(() => {
			setPref('provider', providerId);
			// A provider carries its own base URL and model; stale per-provider
			// overrides from the previous engine must not leak into the new one.
			setPref('apiBaseURL', '');
			setPref('model', '');
			this.pane?.setProviderInfo(providerDisplayName(getProvider(providerId)), providerId);
		});
	}

	/**
	 * 先让 in-flight 翻译**真正停下**,再改配置,最后重启 (审核 P1-9)。
	 *
	 * 缓存身份(provider/model/语言/提示词/术语表/不译词)不是在产出译文时快照
	 * 的,而是在**落盘时**现读 pref。而取消一个正在翻译的页面会走 persistPartial
	 * 把已完成的 chunk 写进段落库 —— 旧顺序是「先 setPref 再取消」,于是引擎 A
	 * 的译文被写进引擎 B 的段落库,重启后依然如此(用户切到 B 却一直读到 A 的
	 * 译文,只有强制重译才能摆脱)。语言切换同理会污染页面缓存。
	 *
	 * 把顺序倒过来 —— 静默 → 改配置 → 重启 —— 落盘就一定发生在旧身份下,
	 * 各归各的键,切回去还能命中。
	 */
	private async quiesceThenReconfigure(apply: () => void): Promise<void> {
		// P3 (2.0.10): 封口 —— 等待期间轮询不得再入队新任务。
		this.quiescing = true;
		try {
			const manager = this.manager;
			if (manager) {
				// 等所有 in-flight(含它们的 persistPartial 落盘)在**旧身份**下结束
				await manager.resetAllAndWait().catch(() => {/* 尽力而为 */});
				if (this.destroyed || this.manager !== manager) {
					return;
				}
			}
			// P2-4 (2.0.9): apply() 里的 setPref 会触发身份 pref 观察者 —— 本路径
			// 自己就要 restart,置闸避免观察者再排一次。
			this.applyingConfigChange = true;
			try {
				apply();
			}
			finally {
				this.applyingConfigChange = false;
			}
			this.restartAfterConfigChange();
		}
		finally {
			// The old work has drained (or the session moved on): saving may resume.
			this.identityWriteGate.restarted();
			this.quiescing = false;
		}
	}

	private restartAfterConfigChange(): void {
		this.compressRounds.clear();
		this.ledger.resetCompressAll();
		this.pageProviderOffset.clear();
		this.detectedSource = null;
		// 必须等 in-flight 真正结束再排新任务 (审核 P1-8): resetAll 只发 abort,
		// 旧任务要等 run() reject 后才离开 scheduler 的 active,紧跟其后的
		// setCurrentPage 会被 isScheduled 挡回 —— 换了服务商/语言之后当前页
		// 不会自动重翻,用户得手动点圆环。
		// P3 (2.0.10): rebuildPool 一并等 —— 池空窗内首个任务的缓存键/lane
		// 会落错引擎。
		const manager = this.manager;
		if (!manager) {
			void this.rebuildPool();
			return;
		}
		void Promise.all([this.rebuildPool().catch(() => {/* 尽力而为 */}), manager.resetAllAndWait()]).then(() => {
			if (this.destroyed || this.manager !== manager) {
				return;
			}
			this.resetPageArchive();
			if (getPref<boolean>('privacyNoticeAccepted', false)) {
				manager.setCurrentPage(adapter.getCurrentPageIndex(this.reader));
			}
		});
	}

	/** 本页每块轮次计数清理(修复/换引擎共用)。 */
	private clearPageRounds(page: number): void {
		const prefix = `page-${page}-`;
		for (const id of [...this.compressRounds.keys()]) {
			if (id.startsWith(prefix)) {
				this.compressRounds.delete(id);
			}
		}
		this.ledger.resetCompress(page);
	}

	/**
	 * 修复本页 (2.1.10, 计划 item 4): 圆环默认动作。**只补缺失/无效/排版失败的
	 * 段**,复用段落库里合格的译文,**不轮换服务商、不清合格缓存**——一次点击
	 * 只为「把这页补齐」,不再像旧版那样在有池时默默换引擎+整页重付费。
	 * (2.3.8: 手动「换引擎重译本页」入口随菜单精简移除;引擎不稳时的自动换家
	 * 仍在 onProviderUnstable 熔断里。)
	 */
	private async retranslateCurrent(): Promise<void> {
		if (!this.manager) {
			this.startTranslating();
			return;
		}
		const page = adapter.getCurrentPageIndex(this.reader);
		this.clearPageRounds(page);
		this.pane?.setBusy(true);
		try {
			await this.manager.retranslatePage(page, 'normal');
		}
		finally {
			this.pane?.setBusy(false);
		}
	}

	/**
	 * 清缓存重译全文 (2.1.10, 计划 item 4): 破坏性动作,先确认。清掉本文档全部
	 * 页面+段落缓存并从头重译,已翻译内容会丢失。
	 */
	private confirmClearCacheRetranslate(): void {
		// 5.2 (审核 D-02): the text says what happens — the shared segment store is
		// not deleted, but no segment is taken from it for this document. A prompt
		// that cannot be shown no longer means yes.
		const win = (Zotero as unknown as { getMainWindow?(): unknown }).getMainWindow?.() ?? null;
		if (confirmDestructive(win, getString('papermirror-confirm-retranslate-title'), getString('papermirror-confirm-retranslate'))) {
			void this.retranslateAll();
		}
	}

	/** Capsule 取消: stop the current page's translation and mark it cancelled. */
	private cancelCurrentTranslation(): void {
		const page = adapter.getCurrentPageIndex(this.reader);
		this.manager?.cancelPage(page);
		this.ledger.resetCompress(page);
		this.pushOverlayProgress({
			phase: 'cancelled',
			currentPage: page + 1,
			totalPages: adapter.getPageCount(this.reader),
			segTotal: 0,
			segTranslated: 0,
			segPlaced: 0,
			kept: 0
		});
	}

	/**
	 * 刷新全部 (menu-bar button) — 强制全量: drop EVERY cached translation for
	 * this document — the in-memory page states, the on-disk page cache AND the
	 * per-segment store (clearAttachmentAllVersions removes the whole attachment
	 * dir, segments included) — so nothing is reused. Because translation is
	 * lazy, this re-runs the current page now; the rest re-translate as they are
	 * viewed. (The ring's 刷新本页 is the lighter 普通刷新 that reuses segments.)
	 */
	private async retranslateAll(): Promise<void> {
		if (!this.manager) {
			this.startTranslating();
			return;
		}
		this.compressRounds.clear();
		this.ledger.resetCompressAll();
		this.pageProviderOffset.clear();
		// 先等所有在飞任务真正解绕再清盘 (2.0.7, 审核 P2-3): resetAll() 只发
		// abort 不等待,被 abort 的任务要到下一个检查点才退出,其 persistPartial
		// 会把已完成段落 enqueue 落盘 —— 落在 clearAttachmentAllVersions 之后时,
		// 用户明确要求丢弃的译文复活,并被紧接着的 normal 运行当段落命中复用,
		// 「强制全量」不成立。resetAllAndWait 与 quiesceThenReconfigure 同构。
		await this.manager.resetAllAndWait();
		this.manager.requireFreshSegments();
		this.resetPageArchive();
		if (this.destroyed) {
			return;
		}
		const item = adapter.getReaderItem(this.reader);
		if (item) {
			try {
				await cacheManager.clearAttachmentAllVersions(item.key);
			}
			catch (e) {
				logger.warn(MODULE, 'retranslateAll: cache clear failed', e);
			}
		}
		// No separate toast: the capsule immediately shows the current page
		// re-translating, which IS the confirmation that 刷新全部 took effect.
		if (getPref<boolean>('privacyNoticeAccepted', false)) {
			this.manager.setCurrentPage(adapter.getCurrentPageIndex(this.reader));
		}
	}

	private async saveSelectionToNote(): Promise<void> {
		if (!this.pane || !this.manager) {
			return;
		}
		const item = adapter.getReaderItem(this.reader);
		if (!item) {
			return;
		}
		const page = adapter.getCurrentPageIndex(this.reader);
		const state = this.manager.getPageState(page);
		if (!state) {
			return;
		}
		// Selection in pane, or the highlighted block, or the whole page
		const selection = this.pane.getSelectionText();
		let original = '';
		let translated = '';
		const selectedId = this.pane.getSelectedBlockId();
		if (selection) {
			translated = selection;
			original = adapter.getSelectedText(this.reader) || (selectedId ? state.blocks.find(b => b.id === selectedId)?.sourceText ?? '' : '');
		}
		else if (selectedId) {
			const block = state.blocks.find(b => b.id === selectedId);
			original = block?.sourceText ?? '';
			translated = state.translations.get(selectedId) ?? '';
		}
		else {
			original = state.blocks.map(b => b.sourceText).join('\n\n');
			translated = this.pane.getPageText(page, state.blocks, state.translations, 'plain');
		}
		if (!translated) {
			return;
		}
		const noteID = await saveTranslationNote(item, {
			originalText: original,
			translatedText: translated,
			documentTitle: item.getDisplayTitle?.() ?? '',
			pageNumber: page + 1,
			attachmentURI: buildAttachmentSelectURI(item)
		});
		if (noteID) {
			this.flashNotice(getString('papermirror-toast-saved'));
		}
		else {
			this.pushFailure(getString('papermirror-status-error'));
		}
	}

	/**
	 * 选中句子解析 (Read Frog-style analysis): explain the current PDF
	 * selection — or the highlighted block — using the configured LLM.
	 */
	private watchAutomaticExplanation(): void {
		// This policy also applies to manual explanations, even when the native
		// PDF selection document is temporarily unavailable.
		try {
			this.localOnlyPrefObserver = registerPrefObserver('localOnlyMode', () => {
				this.explanationRequest?.abort();
				this.explanationRequest = null;
				this.pane?.hideExplanation();
			});
		}
		catch { /* The policy is checked again before dispatch and response commit. */ }
		const doc = adapter.getOriginalSelectionDocument(this.reader);
		if (!doc) return;
		this.pane?.setExplanationDismissDocument(doc);
		const cancelAutomatic = () => {
			if (this.explanationIsAutomatic) {
				this.explanationRequest?.abort();
				this.explanationRequest = null;
				this.pane?.hideExplanation();
			}
		};
		this.disposeAutoExplain = watchAutoExplainSelection({
			document: doc,
			readText: () => adapter.getOriginalSelectedText(this.reader),
			enabled: () =>
				!this.destroyed && !this.isWindowHidden() && getPref<boolean>('privacyNoticeAccepted', false) && getPref<boolean>('autoExplainSelection', true),
			onChange: cancelAutomatic,
			onSelection: text => {
				void this.explainSelection(text, true);
			}
		});
		// Hover-to-peek hides translated nodes, so native PDF text receives the
		// double click. Resolve the paragraph geometrically instead of using
		// PDF.js's word selection.
		const doubleClick = (event: MouseEvent) => {
			if (this.viewMode !== 'overlay' || this.destroyed) return;
			const target = event.target as Element | null;
			if (!target?.closest?.('.textLayer')) return;
			const pageElement = target.closest('.page');
			const pageIndex = Number(pageElement?.getAttribute('data-page-number')) - 1;
			if (!Number.isInteger(pageIndex) || pageIndex < 0) return;
			const view = adapter.getPageView(this.reader, pageIndex);
			const blocks = this.manager?.getPageState(pageIndex)?.blocks;
			if (!view || !blocks) return;
			const rect = view.div.getBoundingClientRect();
			const block = sourceBlockAtPoint(
				blocks,
				event.clientX - rect.left - view.div.clientLeft,
				event.clientY - rect.top - view.div.clientTop,
				view.toCss
			);
			if (!block?.sourceText.trim()) return;
			void this.explainSelection(block.sourceText);
		};
		doc.addEventListener('dblclick', doubleClick, true);
		this.disposeOriginalDoubleClick = () => doc.removeEventListener('dblclick', doubleClick, true);
		try {
			this.autoExplainPrefObserver = registerPrefObserver('autoExplainSelection', value => {
				if (!value) cancelAutomatic();
			});
		}
		catch { /* The trigger still reads the preference before every request. */ }
	}

	async explainSelection(explicitText?: string, automatic = false): Promise<void> {
		if (!this.pane || this.destroyed || !getPref<boolean>('privacyNoticeAccepted', false)) {
			return;
		}
		if (!automatic) this.disposeAutoExplain?.suppressCurrentSelection();
		this.explanationRequest?.abort();
		const request = new AbortController();
		this.explanationRequest = request;
		this.explanationIsAutomatic = automatic;
		let endpointStillAllowed = () => true;
		const live = () =>
			!this.destroyed && !request.signal.aborted
			&& this.explanationRequest === request && !!this.pane && endpointStillAllowed()
			&& (!automatic ||
				(getPref<boolean>('autoExplainSelection', true) && !this.isWindowHidden() && adapter.getOriginalSelectedText(this.reader).trim() === text));
		// 1. Resolve the passage: explicit text > PDF selection > selected block
		let text = (explicitText ?? '').trim() || adapter.getSelectedText(this.reader).trim();
		let context = '';
		const page = adapter.getCurrentPageIndex(this.reader);
		const state = this.manager?.getPageState(page);
		const selectedId = this.pane.getSelectedBlockId();
		if (!text && selectedId && state) {
			text = state.blocks.find(b => b.id === selectedId)?.sourceText ?? '';
		}
		if (!text) {
			this.pane.showExplanation({ error: getString('papermirror-explain-no-selection') });
			return;
		}
		if (state) {
			context = state.blocks.map(b => b.sourceText).join('\n').slice(0, 600);
		}
		// 2. Resolve an LLM-capable provider
		try {
			const settings = await this.providerSettings();
			if (!live()) return;
			const provider = getProvider(settings.providerId);
			if (!canExplain(provider)) {
				if (!automatic) this.pane.showExplanation({ passage: text, error: getString('papermirror-explain-needs-llm') });
				return;
			}
			if (automatic && provider.requiresApiKey && !settings.apiKey) return;
			// Automatic selections stay quiet when the configured cloud endpoint
			// is disallowed. A manual action explains the policy in its card.
			if (automatic && !this.providerEndpointAllowed(settings, provider.defaultBaseURL)) return;
			this.assertProviderEndpointAllowed(settings, provider.defaultBaseURL);
			endpointStillAllowed = () => this.providerEndpointAllowed(settings, provider.defaultBaseURL);
			// 3. Run — 讲解缓存 (2.3.5, 第四批 item7 · API-8): 同段落+同引擎/模型/语言
			// 的解析在会话内缓存,重复选中/误触零请求(重读一段是常态,按次计费)。
			this.pane.showExplanation({ passage: text, loading: true });
			const { target } = this.resolveLanguages(text);
			const cacheKey = hashSourceTexts([text, settings.providerId, settings.model ?? '', target]);
			const cached = this.explainCache.get(cacheKey);
			if (cached) {
				this.lastExplanation = { passage: text, sections: cached, pageNumber: page + 1 };
				this.pane.showExplanation({ passage: text, sections: cached });
				return;
			}
			const item = adapter.getReaderItem(this.reader);
			const result = await explainText(provider, settings, {
				text,
				targetLanguage: target,
				documentTitle: item?.getDisplayTitle?.() ?? '',
				context,
				signal: request.signal
			});
			if (!live()) return;
			const sections = parseExplanationSections(result);
			this.explainCache.set(cacheKey, sections);
			this.lastExplanation = { passage: text, sections, pageNumber: page + 1 };
			this.pane.showExplanation({ passage: text, sections });
		}
		catch (e) {
			if (!live()) return;
			const error = e instanceof PaperMirrorError ? e : new PaperMirrorError('UNKNOWN', String(e));
			const message = error.code === 'NO_API_KEY' ? getString('papermirror-error-no-api-key') : error.message;
			this.pane.showExplanation({ error: message });
			logger.warn(MODULE, 'explainSelection failed', e);
		}
	}

	/** Copy the current deep explanation as plain text. */
	private copyExplanation(): void {
		if (!this.pane || !this.lastExplanation) {
			return;
		}
		const item = adapter.getReaderItem(this.reader);
		const text = explanationToPlainText({
			passage: this.lastExplanation.passage,
			sections: this.lastExplanation.sections,
			documentTitle: item?.getDisplayTitle?.() ?? '',
			pageNumber: this.lastExplanation.pageNumber
		});
		try {
			Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(text);
			this.flashNotice(getString('papermirror-toast-copied'));
		}
		catch (e) {
			logger.warn(MODULE, 'Clipboard copy failed', e);
		}
	}

	/**
	 * 引擎自检 (2.3.0, 第四批 item2 · WF-2): 每个已启用引擎的配置健康度 ——
	 * 纯本地检查(密钥配没配、端点类别、模型),**不发任何网络请求**。
	 *
	 * 2.8.6 (导出方案 P1) 起端点只报枚举: 此前报的是真实主机名,于是一份
	 * "可以放心贴进 issue"的诊断会顺带公开用户自建网关的域名或公司内网主机名。
	 * 自检异常也只报一个布尔 —— 异常消息里常带着端点 URL。
	 */
	private async engineSelfCheck(): Promise<EngineExportRow[]> {
		const engines: EngineExportRow[] = [];
		const ids = this.pool.length ? this.pool : [getPref<string>('provider', 'bing-free')];
		for (const id of ids) {
			const provider = getProvider(id);
			try {
				const s = await this.providerSettingsFor(id);
				engines.push(
					engineExportRow(id, s, { defaultBaseURL: provider?.defaultBaseURL, keyConfigured: !!s.apiKey, requiresKey: !!provider?.requiresApiKey })
				);
			}
			catch {
				engines.push(engineExportRow(id, null, { keyConfigured: false, requiresKey: !!provider?.requiresApiKey }));
			}
		}
		return engines;
	}

	/**
	 * 诊断导出的数据源 (2.8.6, 导出方案 P1)。
	 *
	 * 把"从哪儿取数"与"怎么写文件"分开: 写出逻辑(JSONL 逐行追加、缺失计数、
	 * 阶段化报错)在 `src/export/diagnosticsJsonl.ts` 里,是纯函数式的、可单测的;
	 * 这里只负责把会话里的各处数据接上去。保存对话框与 `Zotero.File.reveal`
	 * 属于平台交互,留给 P3。
	 *
	 * **逐页读**: `readPage` 每次只取一页,读之前 pin、读完立即释放 ——
	 * 导出不把整篇文档拉进内存,也不在整个导出期间挂着淘汰。
	 */
	async diagnosticsExportSource(pluginVersion: string): Promise<DiagnosticsExportSource> {
		const manager = this.manager;
		if (!manager) {
			throw new PaperMirrorError('UNKNOWN', 'No translation session to export.', { retryable: false });
		}
		const engines = await this.engineSelfCheck();
		return {
			pluginVersion,
			generatedAt: new Date(),
			// 冻结的页清单: 导出期间新完成的页不混进来。
			scope: manager.exportScope(),
			summary: () => ({
				engines,
				// 3.1.5: 排版相关偏好进导出 —— 字号/行距倍率直接改变每个盒的容量,
				// 没有它们,no-room/height 的读数解释不了(CAD-RADS p13:164 字译文在
				// 130pt 高的盒里按算放得下却放弃)。全是无隐私的版式数值。
				layoutPrefs: {
					fontSizeFactor: getPref('fontSizeFactor', '1'),
					lineHeightFactor: getPref('lineHeightFactor', '1'),
					viewMode: this.viewMode,
					paneView: this.pane?.getViewKind() ?? null,
					paneWidthPx: this.pane?.paneWidthPx() ?? null
				},
				engineRotations: this.pageProviderOffset.size,
				// 2.12.0: 加权分页必须可审计 —— 权重是从哪些测量算出来的、
				// 算成了多少,都要能在导出里对上,否则"自调"就是黑箱。
				providerThroughput: this.manager?.providerThroughput() ?? {},
				providerWeights: this.manager?.providerWeights() ?? {},
				poolSize: this.pool.length,
				...((): Record<string, unknown> => {
					const diag = manager.exportDiagnostics() as Record<string, unknown>;
					// 逐页数据单独成行,这里只留会话级汇总 —— 否则整份文档的页数据
					// 会在 summary 行里再出现一遍,文件大一倍且两处口径可能不一致。
					const { pages: _pages, ...session } = diag;
					return session;
				})(),
				render: this.pane?.renderMetrics() ?? null,
				// 2.9.5: 路径 1(不依赖渲染的 char 流)每页的结局分布。
				// `charsPathMs` 约 1 ms/页 说明它是立刻失败或立刻返回空 —— 到底是
				// 哪一种,这里回答。它若能修好,整条"等文本层渲染"的时序难题就绕过去了。
				charsPath: this.extractor.charsPathOutcomes(),
				// 2.9.9: 路径 1.5 每页的结局 —— 2.9.7 一页都没走通,而日志里一个字都没有。
				textContentPath: this.extractor.textContentOutcomes(),
				// 2.9.6: 出路探针 —— 标准 PDF.js 的 getTextContent 在不在。
				// 它不依赖页面渲染,可用就意味着那个绕了六个版本的难题有了根治办法。
				textContentApi: this.extractor.textContentApiState(),
				cacheWrites: cacheManager.cacheWriteStats()
			}),
			readPage: async (pageIndex: number) => {
				const state = manager.getPageState(pageIndex);
				const archived = await this.pageArchive.get(pageIndex, state?.blocks.length ? pageContentKey(state.blocks, state.translations) : undefined);
				if (archived?.diagnostics) {
					const placement = archived.placement as { stats?: unknown; geometryAudit?: unknown } | undefined;
					return {
						...archived.diagnostics,
						snapshotSource: 'archived',
						currentLifecycle: state?.status ?? 'released',
						geometryAudit: placement?.geometryAudit ?? null,
						placement: placement?.stats ?? null,
						placementProbe: archived.probe ?? 'not-sampled'
					};
				}
				const row = manager.exportPageDiagnostics(pageIndex);
				if (!row) {
					throw new PaperMirrorError('UNKNOWN', 'page state is gone', { retryable: false });
				}
				// 块级口径联表 (2.7.0, 审核 B-1): 排版放弃的块 state → 'unplaced'
				// + abandonReason —— 与一次性诊断走同一个 joinPlacementOutcome。
				const joined = joinPlacementOutcome([row] as Parameters<typeof joinPlacementOutcome>[0], this.abandonedBlocks)[0] ?? row;
				return {
					...joined,
					geometryAudit: this.geometryAudits.get(pageIndex) ?? null,
					placement: this.placementStats.get(pageIndex) ?? null,
					// 探针只在调试日志开启时采样 —— 没采到就如实说,不冒充"没问题"。
					placementProbe: this.placementProbe.get(pageIndex) ?? 'not-sampled'
				};
			},
			pin: (pageIndex: number) => {
				this.exportPins.add(pageIndex);
			},
			unpin: (pageIndex: number) => {
				this.exportPins.delete(pageIndex);
			}
		};
	}

	/**
	 * 「更多」菜单的两个导出入口 (2.8.8, 导出方案 P3)。
	 *
	 * 流程: (语料才有)隐私确认 → 选择保存位置 → 逐页写入 → 成功后「显示文件」。
	 *
	 * 四条不肯让步的规矩,都在这个方法里:
	 *
	 *   1. **保存对话框取消 = 直接结束** —— 不写文件、不回落别的目录、不提示成功;
	 *   2. **对话框拉不起来时先问再写**,绝不自动把含全文的语料写到别处;
	 *   3. **失败只报失败并指明阶段**,失败后绝不提示成功,半份文件顺手删掉;
	 *   4. 导出期间**不发任何翻译请求、不清缓存、不刷新翻译** —— 有副作用的只有
	 *      逐页短时 pin 与写文件。
	 */
	private async runExport(kind: ExportKind): Promise<void> {
		try {
			await this.runExportInner(kind);
		}
		catch (e) {
			// 兜底: 调用方是 `void this.runExport(...)`,漏出去的 rejection 会被
			// 静默吞掉 —— 2.8.10 真机上"点了 Save 却毫无反应"就有它一份。
			// 导出可以失败,但**不能没有回音**。
			logger.warn(MODULE, 'export failed outside the write loop', e);
			this.flashNotice(
				getString('papermirror-notice-export-failed-stage', {
					stage: e instanceof ExportStageError ? stageLabel(e.stage) : getString('papermirror-export-stage-unknown')
				})
			);
		}
	}

	private async runExportInner(kind: ExportKind): Promise<void> {
		if (!this.manager) {
			return;
		}
		const version = pluginVersion();
		if (kind === 'corpus' && !this.confirmCorpusPrivacy()) {
			return;
		}
		let source: DiagnosticsExportSource | CorpusExportSource;
		try {
			source = kind === 'corpus' ? await this.corpusExportSource(version) : await this.diagnosticsExportSource(version);
		}
		catch (e) {
			logger.warn(MODULE, 'export could not be prepared', e);
			this.flashNotice(getString('papermirror-notice-export-no-session'));
			return;
		}
		const fileName = exportFileName({ kind, version, at: source.generatedAt });
		const target = await this.resolveSavePath(fileName, kind);
		if (!target) {
			return; // 取消,或用户不同意写备用目录 —— 已各自提示过
		}

		const total = source.scope.length;
		this.flashNotice(getString('papermirror-notice-exporting', { total }));
		source.onProgress = (done, all) => {
			// 每页都刷会把提示刷成噪音;整十页与最后一页足够看出在动。
			if (done === all || done % 10 === 0) {
				this.flashNotice(getString('papermirror-notice-exporting-progress', { done, all }));
			}
		};
		const sink = new FileJsonlSink(target);
		try {
			await prepareTarget(target);
			const result = kind === 'corpus'
				? await writeCorpusJsonl(sink, source as CorpusExportSource)
				: await writeDiagnosticsJsonl(sink, source as DiagnosticsExportSource);
			const missing = result.pageReadFailures ? getString('papermirror-notice-exported-read-failures', { count: result.pageReadFailures }) : '';
			const withheld = kind === 'corpus' && (result as CorpusExportResult).translationsWithheld
				? getString('papermirror-notice-exported-withheld', { count: (result as CorpusExportResult).translationsWithheld })
				: '';
			const shown = revealFile(target, this.revealFn());
			this.flashNotice(
				`${getString('papermirror-notice-exported', { pages: result.pagesWritten })}${missing}${withheld}`
					+ (shown ? '' : ` —— ${target}`)
					+ (kind === 'corpus' ? getString('papermirror-notice-exported-corpus-warning') : '')
			);
			logger.info(MODULE, `export written: ${result.linesWritten} lines`);
		}
		catch (e) {
			// 失败绝不提示成功,并且必须说得出卡在哪一步。
			const stage = e instanceof ExportStageError ? stageLabel(e.stage) : getString('papermirror-export-stage-unknown');
			await sink.discardPartial();
			logger.warn(MODULE, `export failed at ${stage}`, e);
			this.flashNotice(getString('papermirror-notice-export-failed-incomplete', { stage }));
		}
	}

	/** 语料的隐私确认。**弹不出对话框就不导出** —— 含全文的文件不能默默写出去。 */
	private confirmCorpusPrivacy(): boolean {
		const prompt = (Services as unknown as { prompt?: { confirm(parent: unknown, title: string, text: string): boolean } }).prompt;
		const win = (Zotero as unknown as { getMainWindow?(): unknown }).getMainWindow?.() ?? null;
		if (!prompt?.confirm) {
			this.flashNotice(getString('papermirror-notice-corpus-no-dialog'));
			return false;
		}
		try {
			return prompt.confirm(win, getString('papermirror-confirm-corpus-title'), getString('papermirror-confirm-corpus'));
		}
		catch {
			return false;
		}
	}

	/**
	 * 选保存位置。返回 null = 结束(用户取消,或不同意写备用目录)。
	 *
	 * 对话框拉不起来时**弹一次询问**再写备用目录 —— 绝不自动把含全文的语料
	 * 写到用户没点头的地方。
	 */
	private async resolveSavePath(fileName: string, kind: ExportKind): Promise<string | null> {
		const win = (Zotero as unknown as { getMainWindow?(): unknown }).getMainWindow?.() ?? null;
		const fallbackDir = ((): string | null => {
			try {
				return (Zotero as unknown as { DataDirectory?: { dir: string } }).DataDirectory?.dir ?? null;
			}
			catch {
				return null;
			}
		})();
		const target = await pickSavePath(fileName, {
			defaultDir: fallbackDir,
			createPicker: (name) =>
				this.createSavePicker(name, getString(kind === 'corpus' ? 'papermirror-save-corpus-title' : 'papermirror-save-diagnostics-title'), win)
		});
		if (target.kind === 'cancelled') {
			this.flashNotice(getString('papermirror-notice-cancelled'));
			return null;
		}
		if (target.kind === 'picked') {
			return ensureNoOverwrite(target.path);
		}
		if (target.kind === 'no-path') {
			// 对话框开出来过 —— 不能再问"无法打开保存对话框",也不能说"用户取消了"。
			logger.warn(MODULE, `save dialog gave no path: ${target.reason ?? 'unknown'}`);
			this.flashNotice(getString('papermirror-notice-no-save-location'));
			return null;
		}
		// —— 对话框不可用: 先问,同意才写。
		logger.warn(MODULE, `save dialog unavailable: ${target.reason ?? 'unknown'}`);
		if (!target.suggestedDir) {
			this.flashNotice(getString('papermirror-notice-no-save-dialog'));
			return null;
		}
		const prompt = (Services as unknown as { prompt?: { confirm(parent: unknown, title: string, text: string): boolean } }).prompt;
		const agreed = ((): boolean => {
			try {
				return prompt?.confirm(
					win,
					getString('papermirror-confirm-no-save-dialog-title'),
					getString('papermirror-confirm-no-save-dialog', { dir: target.suggestedDir })
				) === true;
			}
			catch {
				return false;
			}
		})();
		if (!agreed) {
			this.flashNotice(getString('papermirror-notice-cancelled'));
			return null;
		}
		return uniquePathIn(target.suggestedDir, fileName);
	}

	/**
	 * 拉起保存对话框的三级尝试 (2.8.8 真机修正)。
	 *
	 * 2.8.8 首版只走裸 `nsIFilePicker.init(window, …)`,在真机上直接落到了"无法打开
	 * 保存对话框"的回落分支 —— **Firefox 111+ 起 `init()` 的第一个参数是
	 * BrowsingContext,不是 window**,传错就抛。Zotero 7 自带的 `FilePicker` 包装
	 * 正是为了抹平这件事,所以把它放在第一位:
	 *
	 *   1. `chrome://zotero/content/modules/filePicker.mjs` 的 `FilePicker`
	 *      (`show()` 返回 Promise;`file` 直接就是路径字符串);
	 *   2. 裸 `nsIFilePicker` + **BrowsingContext**;
	 *   3. 裸 `nsIFilePicker` + window(更老的 Zotero)。
	 *
	 * 三条都不成才回落到"询问备用目录" —— 那条分支仍然保留,平台再变也不会变成
	 * "默默写到某个地方"。
	 */
	private createSavePicker(fileName: string, title: string, win: unknown): PickerHandle | null {
		const zoteroPicker = ((): PickerHandle | null => {
			try {
				const mod = (ChromeUtils as unknown as { importESModule(url: string): Record<string, unknown> }).importESModule(
					'chrome://zotero/content/modules/filePicker.mjs'
				);
				const Ctor = mod.FilePicker as
					(new() => {
						init(win: unknown, title: string, mode: number): void;
						appendFilter(title: string, filter: string): void;
						defaultString: string;
						show(): Promise<number>;
						file: unknown;
						modeSave?: number;
						returnOK?: number;
						returnReplace?: number;
					}) |
					undefined;
				if (!Ctor) {
					return null;
				}
				const fp = new Ctor();
				fp.init(win, title, fp.modeSave ?? MODE_SAVE);
				fp.appendFilter('JSON Lines', '*.jsonl');
				fp.defaultString = fileName;
				return {
					// 判"成功"而不是判"取消": 常量取不到时(包装没暴露 returnCancel
					// 就是这种情况)未知取值会被当成 ok,于是取消也走进了后面的读路径,
					// 而那一步一抛就被算成"没有对话框" —— 2.8.9 真机上的原样。
					show: async () => {
						const result = await fp.show();
						return result === (fp.returnOK ?? RETURN_OK) || result === (fp.returnReplace ?? RETURN_REPLACE) ? 'ok' : 'cancel';
					},
					path: () => pickerPath(fp.file)
				};
			}
			catch (e) {
				logger.debug(MODULE, 'Zotero FilePicker unavailable', e);
				return null;
			}
		})();
		if (zoteroPicker) {
			return zoteroPicker;
		}

		const raw = Components.classes['@mozilla.org/filepicker;1']?.createInstance(Components.interfaces.nsIFilePicker) as {
			init(parent: unknown, title: string, mode: number): void;
			appendFilter(title: string, filter: string): void;
			defaultString: string;
			open(cb: (result: number) => void): void;
			file: unknown;
			modeSave?: number;
			returnOK?: number;
			returnReplace?: number;
		} | undefined;
		if (!raw) {
			return null;
		}
		// Firefox 111+ 要 BrowsingContext;更老的要 window。两个都试,谁不抛用谁。
		const parents = [(win as { browsingContext?: unknown } | null)?.browsingContext, win].filter(p => p !== undefined && p !== null);
		let initialised = false;
		for (const parent of parents) {
			try {
				raw.init(parent, title, raw.modeSave ?? MODE_SAVE);
				initialised = true;
				break;
			}
			catch (e) {
				logger.debug(MODULE, 'nsIFilePicker.init rejected this parent', e);
			}
		}
		if (!initialised) {
			return null;
		}
		raw.appendFilter('JSON Lines', '*.jsonl');
		raw.defaultString = fileName;
		return {
			show: async () => {
				const result = await new Promise<number>(resolve => raw.open(resolve));
				return result === (raw.returnOK ?? RETURN_OK) || result === (raw.returnReplace ?? RETURN_REPLACE) ? 'ok' : 'cancel';
			},
			path: () => pickerPath(raw.file)
		};
	}

	/** `Zotero.File.reveal` 不一定存在 —— 拿不到就返回 undefined,由调用方回落到路径提示。 */
	private revealFn(): ((path: string) => void) | undefined {
		const file = (Zotero as unknown as { File?: { reveal?(path: string): void } }).File;
		return typeof file?.reveal === 'function' ? (path: string) => file.reveal!(path) : undefined;
	}

	/**
	 * 语料导出的数据源 (2.8.7, 导出方案 P2)。
	 *
	 * 每一页做三件事,**都不发任何翻译请求**:
	 *
	 *   1. **重新解析**结构 —— 直接调 `extractor.extractPage`,那就是翻译当初走的
	 *      同一条流水线(方案 §1.1 要求"喂同样的 opts",共用同一个函数是最彻底的
	 *      做法,不会有"检查用的链和真链慢慢分叉"这种事);
	 *   2. **核对**留存结构与重建结构,并先查四项可变输入有没有变 —— 变了就直接
	 *      `unverifiable`,不拿"碰巧相等"当证据;
	 *   3. **取译文**: 内存里还在就用内存的,已被淘汰则读页缓存复原。
	 *      结构不匹配时照样把译文交给写出器 —— 由写出器统一扣下并计数,
	 *      这条闸只有一处,不靠这里自觉。
	 *
	 * spans 只有渲染过的页才拿得到(文本层来自 DOM),拿不到就标 `missing:not-rendered`
	 * —— **不拿重建的结构冒充 spans**。
	 */
	async corpusExportSource(pluginVersion: string): Promise<CorpusExportSource> {
		const manager = this.manager;
		if (!manager) {
			throw new PaperMirrorError('UNKNOWN', 'No translation session to export.', { retryable: false });
		}
		const engines = await this.engineSelfCheck();
		return {
			pluginVersion,
			generatedAt: new Date(),
			scope: manager.exportScope(),
			summary: () => ({
				engines,
				engineRotations: this.pageProviderOffset.size,
				// 2.12.0: 加权分页必须可审计 —— 权重是从哪些测量算出来的、
				// 算成了多少,都要能在导出里对上,否则"自调"就是黑箱。
				providerThroughput: this.manager?.providerThroughput() ?? {},
				providerWeights: this.manager?.providerWeights() ?? {},
				poolSize: this.pool.length,
				...((): Record<string, unknown> => {
					const diag = manager.exportDiagnostics() as Record<string, unknown>;
					const { pages: _pages, ...session } = diag;
					return session;
				})()
			}),
			readPage: async (pageIndex: number): Promise<CorpusPageRecord> => {
				const state = manager.getPageState(pageIndex);
				const spans = this.pageSpans(pageIndex);
				const key = state?.blocks.length ? pageContentKey(state.blocks, state.translations) : undefined;
				const archived = await this.pageArchive.get(pageIndex, key);
				if (archived) return archived;

				// —— 内存里还有原件就用原件 (2.8.12 真机修正)。
				//
				// 原方案假定"结构只能重新解析",漏了最短的一条: 没被淘汰的页,
				// `state.blocks` 就是翻译当时用的那份结构本身。它比任何重建都硬,
				// 译文按 id 对齐是定义上成立的。而重解析在这个文档上根本走不通 ——
				// 它的抽取路径是 text-layer,而**文本层只对当前渲染着的那几页存在**,
				// 导出时早翻过去了,于是 39 页全都重解析出 0 块。
				if (state && state.blocks.length) {
					return {
						spans: spans ?? null,
						...(spans ? {} : { spansMissing: 'missing:not-rendered' as const }),
						blocks: JSON.parse(JSON.stringify(state.blocks)) as SourceBlock[],
						blocksSource: 'live',
						check: { structureMatch: 'as-translated', blocksCompared: state.blocks.length },
						translations: [...state.translations].map(([id, translatedText]) => ({ id, translatedText })),
						translationSource: 'live'
					};
				}
				// —— 原件已被淘汰: 只能重解析,而且必须如实标注它的可信度。
				const before = this.extractor.extractInputsFor(pageIndex);
				// 与翻译当时**同一条**流水线,不是"另写一份检查用的解析"。
				const rebuilt = await this.extractor.extractPage(pageIndex);
				const after = this.extractor.extractPathFor(pageIndex);
				const inputsChanged = changedExtractInputs(before, { ...this.extractor.currentExtractInputs(pageIndex), ...(after ? { path: after } : {}) });
				// 一块都没重建出来 ≠ 这页没内容 —— 多半是文本层不在。如实说。
				if (!rebuilt.length) {
					return {
						spans: spans ?? null,
						...(spans ? {} : { spansMissing: 'missing:not-rendered' as const }),
						blocks: [],
						blocksSource: 're-extracted',
						blocksMissing: 'missing:not-rendered',
						check: { structureMatch: 'unverifiable', blocksCompared: 0, unverifiableReasons: ['re-extraction-unavailable'] },
						translations: null,
						translationsMissing: state?.evicted ? 'missing:evicted' : 'missing:never-processed'
					};
				}
				// 被卸过的页没有留存结构可比 —— checkStructure 如实报 no-stored-structure,
				// 不是"比过了且相等";这时缓存里的译文按块 id 贴过来会错位,不贴。
				const check = checkStructure(null, rebuilt, { inputsChanged });
				const { translations, translationSource, translationsMissing } = await this.corpusTranslations(pageIndex, state, rebuilt);
				return {
					spans: spans ?? null,
					...(spans ? {} : { spansMissing: 'missing:not-rendered' as const }),
					blocks: rebuilt,
					blocksSource: 're-extracted',
					check,
					translations,
					...(translationSource ? { translationSource } : {}),
					...(translationsMissing ? { translationsMissing } : {})
				};
			},
			pin: (pageIndex: number) => {
				this.exportPins.add(pageIndex);
			},
			unpin: (pageIndex: number) => {
				this.exportPins.delete(pageIndex);
			}
		};
	}

	/** 这一页的译文: 内存 → 页缓存 → 说不出来就如实标缺失。**不发请求。** */
	private async corpusTranslations(
		pageIndex: number,
		state: PageTranslationState | undefined,
		rebuilt: SourceBlock[]
	): Promise<
		{ translations: { id: string; translatedText: string }[] | null; translationSource?: TranslationSource; translationsMissing?: TranslationMissing }
	> {
		if (state && state.translations.size) {
			return { translations: [...state.translations].map(([id, translatedText]) => ({ id, translatedText })), translationSource: 'live' };
		}
		if (!state) {
			return { translations: null, translationsMissing: 'missing:never-processed' };
		}
		try {
			// Rebuilt display text alone cannot identify a translated continuation.
			// Recover the same source-only evidence as the normal cache read path.
			if (!this.manager) return { translations: null, translationsMissing: 'missing:cache-miss' };
			const contextual = await this.manager.contextualizeSource(pageIndex, rebuilt);
			const parts = await this.cacheKey(
				pageIndex,
				contextual.map(contextualSourceText),
				undefined,
				rebuilt.map(b => b.sourceText).join('\n').slice(0, 2000)
			);
			const hit = parts ? await cacheManager.readPage(parts) : null;
			if (hit && hit.length) {
				return { translations: hit, translationSource: 'restored-from-cache' };
			}
		}
		catch (e) {
			logger.debug(MODULE, `corpus: cache restore failed for page ${pageIndex + 1}`, e);
		}
		// 被卸过、缓存也没有 —— 两种缺失分开说,后者不冒充前者。
		return { translations: null, translationsMissing: state.evicted ? 'missing:evicted' : 'missing:cache-miss' };
	}

	/** 这一页的文本层 spans(夹具同格式);没渲染过就拿不到,返回 null。 */
	private pageSpans(pageIndex: number): unknown | null {
		try {
			const page = adapter.getTextLayerItems(this.reader, pageIndex);
			if (!page || !page.items.length) {
				return null;
			}
			return {
				source: 'document',
				page: pageIndex + 1,
				pageWidth: page.pageWidth,
				pageHeight: page.pageHeight,
				items: page.items.map(i => ({ text: i.text, rect: i.rect, ...(i.fontSize ? { fontSize: i.fontSize } : {}) }))
			};
		}
		catch {
			return null;
		}
	}

	/**
	 * 诊断导出: sanitized per-page diagnostics (statuses, request/retry/429
	 * counts, keep-origin reasons) → clipboard as JSON.
	 *
	 * 硬性不变量: NO source text, NO translations, NO keys (审核 P0-2)。
	 * 1.1.7 曾把「语料」并进这个按钮,于是一个叫「诊断」的动作会把整页原文
	 * 放进剪贴板 —— 用户在「提交诊断」的心智下不会预期这一点,粘进 issue 就
	 * 等于公开了未发表稿件。语料已拆回独立的「语料」按钮 (copyLayoutCorpus),
	 * 那个按钮的名字与提示都明说含原文,导出动作本身即知情授权。
	 */
	private async copyDiagnostics(): Promise<void> {
		if (!this.manager) {
			return;
		}
		try {
			// 引擎自检 (2.3.0, 第四批 item2 · WF-2): 随诊断产出每个已启用引擎的
			// 配置健康度 —— 纯本地检查(密钥是否已配、端点主机、模型、熔断轮换
			// 次数),**不发任何网络请求**,也绝不含密钥本体。
			const engines = await this.engineSelfCheck();
			const payload = {
				plugin: 'PaperMirror',
				generatedAt: new Date().toISOString(),
				engines,
				// 会话内熔断/手动轮换过的页数(>0 说明有引擎不稳被换过)。
				engineRotations: this.pageProviderOffset.size,
				// 2.12.0: 加权分页必须可审计 —— 权重是从哪些测量算出来的、
				// 算成了多少,都要能在导出里对上,否则"自调"就是黑箱。
				providerThroughput: this.manager?.providerThroughput() ?? {},
				providerWeights: this.manager?.providerWeights() ?? {},
				poolSize: this.pool.length,
				...((): Record<string, unknown> => {
					const diag = this.manager.exportDiagnostics() as Record<string, unknown>;
					// 块级口径联表 (2.7.0, 审核 B-1): 排版放弃的块 state → 'unplaced'
					// + abandonReason,不再报成 translated。
					const pages = diag.pages;
					return Array.isArray(pages)
						? { ...diag, pages: joinPlacementOutcome(pages as Parameters<typeof joinPlacementOutcome>[0], this.abandonedBlocks) }
						: diag;
				})(),
				// 几何安全复核结果 (1.1.2 诊断闭环): 页号 → 违例/调整/保留计数。
				geometryAudits: [...this.geometryAudits.entries()].sort((a, b) => a[0] - b[0]).map(([page, r]) => ({ page: page + 1, ...r })),
				// 放置统计全类目 (P3, 2.0.10): committed 之外的「有意保留」口径
				// (imageExcluded/tooSmall/tableIntentional) 显式可见 —— 图像准入
				// 阈值收紧 (P2-15) 后误拒面变大能在这里被发现。纯计数,无文本。
				placement: [...this.placementStats.entries()].sort((a, b) => a[0] - b[0]).map(([page, p]) => ({ page: page + 1, ...p })),
				// Placement 探针 (审核: 封面标题空洞): 每块 base 位图/遮罩取样。
				// baseInk=false → 底图就没画这些字 (独立 page.render 的字形/时序缺口,
				// 放弃兜底无原文可露); baseInk=true & maskOpaque 且非 committed →
				// 遮罩误盖真原文。只几何+布尔,无文本。
				placementProbe: [...this.placementProbe.entries()].sort((a, b) => a[0] - b[0]).map(([page, rows]) => ({ page: page + 1, blocks: rows })),
				// 2.8.4 (性能第五批: 先量再改): 渲染与缓存写盘的计量。纯计数与
				// 毫秒,不含路径、不含内容。第五批**只加计量、不改行为** ——
				// 分片与补译尾部的改动要等这几个数字在真实长文档上说话。
				render: this.pane?.renderMetrics() ?? null,
				cacheWrites: cacheManager.cacheWriteStats()
			};
			Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(
				JSON.stringify(payload, null, 2)
			);
			this.flashNotice(getString('papermirror-notice-diagnostics-copied'));
		}
		catch (e) {
			logger.warn(MODULE, 'diagnostics copy failed', e);
		}
	}

	/**
	 * 布局语料导出 (独立动作, 审核 P0-2): 当前页文本层 span → dump-spans 同格式
	 * JSON 进剪贴板,供回归测试语料与版面排障使用。
	 *
	 * 与「诊断」的区别必须对用户可见: 这份 JSON **含本页原文文本与坐标**,
	 * 所以按钮叫「语料」、提示明说含原文、复制后的 toast 再提醒一次。
	 * 仍然不含译文,也不含密钥。
	 */
	private copyLayoutCorpus(): void {
		try {
			const corpus = this.layoutCorpus();
			if (!corpus) {
				this.flashNotice(getString('papermirror-notice-no-corpus'));
				return;
			}
			const payload = {
				plugin: 'PaperMirror',
				generatedAt: new Date().toISOString(),
				note: 'CONTAINS SOURCE TEXT of the current page (layout corpus for regression tests).',
				currentPageCorpus: corpus
			};
			Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(
				JSON.stringify(payload, null, 2)
			);
			this.flashNotice(getString('papermirror-notice-corpus-copied'));
		}
		catch (e) {
			logger.warn(MODULE, 'corpus copy failed', e);
		}
	}

	/**
	 * 术语表出口 (1.1.2, 参照 BabelDOC automatic_term_extractor 的思想做成
	 * 增量形态): docMemory 边翻边学的「术语(ABBR)」对 → TSV 进剪贴板,
	 * 用户可直接粘贴进词汇表或表格里编辑。
	 */
	/** 上次「保存术语到词汇表」前的快照 —— 一键撤销 (2.3.1, item3 · WF-8)。 */
	private glossaryUndo: { json: string; added: number } | null = null;

	private copyTermsTsv(terms: { source: string; target: string }[]): void {
		try {
			const tsv = terms.map(t => `${t.source}\t${t.target}`).join('\n');
			Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(tsv);
			this.flashNotice(getString('papermirror-notice-terms-copied', { count: terms.length }));
		}
		catch (e) {
			logger.warn(MODULE, 'term table copy failed', e);
		}
	}

	/**
	 * 「术语」名称与行为统一 (2.3.1, 计划 第四批 item3 · WF-8): 不再只复制 TSV,
	 * 而是**预览并保存到词汇表** —— 与既有词汇表去重、确认框预览、保存为
	 * 'suggested'(参考,不强制模型)、支持一键撤销;「编辑」在设置页词汇表
	 * 编辑器闭环。确认框如实提示: 词汇表是译文身份的一部分(glossaryHash 入
	 * 缓存键),保存会使本篇已缓存译文在下次打开时按新术语重译。
	 * 「仅复制 TSV」保留为确认框第二按钮(旧行为不丢)。
	 */
	private previewSaveLearnedTerms(): void {
		const terms = this.manager?.learnedTerms() ?? [];
		if (!terms.length) {
			this.flashNotice(getString('papermirror-notice-no-terms'));
			return;
		}
		const existingJson = getPref<string>('glossaryGlobal', '[]');
		const existing = parseGlossaryJSON(existingJson);
		// 去重: 先对既有词汇表,再对本篇自身(纯函数,单测覆盖)。
		const fresh = dedupeLearnedTerms(existing, terms);
		const prompt =
			(Services as unknown as {
				prompt?: {
					confirm(parent: unknown, title: string, text: string): boolean;
					confirmEx?(
						parent: unknown,
						title: string,
						text: string,
						flags: number,
						b0: string | null,
						b1: string | null,
						b2: string | null,
						check: string | null,
						state: { value: boolean }
					): number;
				};
			}).prompt;
		const win = (Zotero as unknown as { getMainWindow?(): unknown }).getMainWindow?.() ?? null;
		if (!fresh.length) {
			// 全部已在词汇表 → 提供撤销上次保存(若有)。
			if (this.glossaryUndo && prompt?.confirm) {
				const undo = this.glossaryUndo;
				if (
					prompt.confirm(
						win,
						getString('papermirror-confirm-terms-undo-title'),
						getString('papermirror-confirm-terms-undo', { count: terms.length, added: undo.added })
					)
				) {
					setPref('glossaryGlobal', undo.json);
					this.glossaryUndo = null;
					this.flashNotice(getString('papermirror-notice-terms-undone', { added: undo.added }));
				}
			}
			else {
				this.flashNotice(getString('papermirror-notice-terms-all-present', { count: terms.length }));
			}
			return;
		}
		const PREVIEW_MAX = 12;
		const previewLines = fresh.slice(0, PREVIEW_MAX).map(t => `${t.source} → ${t.target}`);
		if (fresh.length > PREVIEW_MAX) {
			previewLines.push(getString('papermirror-terms-more', { count: fresh.length }));
		}
		const text = `${getString('papermirror-terms-preview-head', { fresh: fresh.length, existing: existing.length })}\n\n`
			+ previewLines.join('\n')
			+ `\n\n${getString('papermirror-terms-preview-foot')}`
			+ `\n${getString('papermirror-terms-preview-note')}`;
		let choice = 0; // 0=保存 1=仅复制TSV 2=取消
		try {
			if (prompt?.confirmEx) {
				// STD flags: (BUTTON_TITLE_IS_STRING=127) 每键位 <<0/8/16。
				const IS_STRING = 127;
				choice = prompt.confirmEx(
					win,
					getString('papermirror-terms-dialog-title'),
					text,
					IS_STRING | (IS_STRING << 8) | (IS_STRING << 16),
					getString('papermirror-terms-save'),
					getString('papermirror-terms-copy-tsv'),
					getString('papermirror-cancel'),
					null,
					{ value: false }
				);
			}
			else if (prompt?.confirm) {
				choice = prompt.confirm(win, getString('papermirror-terms-dialog-title'), text) ? 0 : 2;
			}
		}
		catch {
			choice = 2; // 无法弹框时不做破坏性动作
		}
		if (choice === 1) {
			this.copyTermsTsv(terms);
			return;
		}
		if (choice !== 0) {
			return;
		}
		this.glossaryUndo = { json: existingJson, added: fresh.length };
		const merged = [...existing, ...fresh.map(t => ({ source: t.source, target: t.target, mode: 'suggested' as const }))];
		setPref('glossaryGlobal', serializeGlossary(merged));
		this.flashNotice(getString('papermirror-notice-terms-saved', { count: fresh.length }));
	}

	/**
	 * 布局语料一键导出 (1.1.6): 当前页文本层 span → dump-spans 同格式 JSON
	 * 进剪贴板,免终端。注意与「诊断」不同:语料含本页原文文本与坐标(回归
	 * 测试需要),导出动作本身即用户授权;不含译文、不含密钥。
	 */
	private layoutCorpus(): unknown {
		try {
			const pageIndex = adapter.getCurrentPageIndex(this.reader);
			const page = adapter.getTextLayerItems(this.reader, pageIndex);
			if (!page || !page.items.length) {
				return null;
			}
			return {
				source: adapter.getReaderItem(this.reader)?.getDisplayTitle?.() ?? 'document',
				page: pageIndex + 1,
				pageWidth: page.pageWidth,
				pageHeight: page.pageHeight,
				items: page.items.map(i => ({ text: i.text, rect: i.rect, ...(i.fontSize ? { fontSize: i.fontSize } : {}) }))
			};
		}
		catch (e) {
			logger.warn(MODULE, 'corpus export failed', e);
			return null;
		}
	}

	/** Save the current deep explanation as a child note. */
	private async saveExplanationToNote(): Promise<void> {
		const item = adapter.getReaderItem(this.reader);
		if (!this.pane || !this.lastExplanation || !item) {
			return;
		}
		const noteID = await saveExplanationNote(item, {
			passage: this.lastExplanation.passage,
			sections: this.lastExplanation.sections,
			documentTitle: item.getDisplayTitle?.() ?? '',
			pageNumber: this.lastExplanation.pageNumber,
			attachmentURI: buildAttachmentSelectURI(item)
		});
		if (noteID) {
			this.flashNotice(getString('papermirror-toast-saved'));
		}
		else {
			this.pushFailure(getString('papermirror-status-error'));
		}
	}

	/** Drop every cached translation for this attachment, then re-translate. */
	async clearCurrentCache(): Promise<void> {
		const item = adapter.getReaderItem(this.reader);
		if (!item) {
			return;
		}
		try {
			await cacheManager.clearAttachmentAllVersions(item.key);
			// No toast: retranslateCurrent() makes the capsule show progress.
			await this.retranslateCurrent();
		}
		catch (e) {
			logger.warn(MODULE, 'clearCurrentCache failed', e);
			this.pushFailure(getString('papermirror-status-error'));
		}
	}

	private openSettings(): void {
		try {
			(Zotero as unknown as { Utilities: { Internal: { openPreferences?: (pane: string) => void } } }).Utilities.Internal.openPreferences?.(
				'papermirror-prefpane'
			);
		}
		catch (e) {
			logger.warn(MODULE, 'openSettings failed', e);
		}
	}

	private swapSides(): void {
		const current = getPref<string>('paneSide', 'right');
		const next = current === 'right' ? 'left' : 'right';
		this.split?.setSide(next);
		this.pane?.setPaneSide(next);
	}

	close(): void {
		this.destroy();
		this.onClosed();
	}

	destroy(): void {
		if (this.destroyed) {
			return;
		}
		this.destroyed = true;
		// 5.3.0: one failing step must not skip the rest. A tab is closed
		// BEFORE we hear about it, so the reader's documents are already dead
		// and the first listener removal threw "can't access dead object":
		// the pref observers, the poll interval, the manager, the pane and every
		// page canvas after it were never released. Zotero's pref observer list
		// then kept the whole session — and after an update, the old add-on —
		// alive for good. Non-DOM resources go first; every step is guarded.
		const step = (label: string, run: () => void): void => {
			try {
				run();
			}
			catch (e) {
				logger.debug(MODULE, `destroy: ${label} failed (ignored)`, e);
			}
		};
		step('request', () => this.explanationRequest?.abort());
		this.explanationRequest = null;
		for (const id of [this.autoExplainPrefObserver, this.localOnlyPrefObserver, ...this.identityPrefObservers]) {
			if (id !== null) step('pref observer', () => unregisterPrefObserver(id));
		}
		this.autoExplainPrefObserver = null;
		this.localOnlyPrefObserver = null;
		this.identityPrefObservers = [];
		if (this.pollTimer !== null) clearInterval(this.pollTimer);
		this.pollTimer = null;
		if (this.pageRefreshTimer !== null) clearTimeout(this.pageRefreshTimer);
		this.pageRefreshTimer = null;
		if (this.identityRestartTimer !== null) clearTimeout(this.identityRestartTimer);
		this.identityRestartTimer = null;
		for (const timer of this.taskHideTimers.values()) clearTimeout(timer);
		this.taskHideTimers.clear();
		this.tasks.clear();
		this.translatedPages.clear();
		this.lastPartial = null;
		step('manager', () => this.manager?.dispose());
		this.manager = null;
		step('archive', () => void this.pageArchive.close());
		this.continuationUnits.clear();
		// 5.0: every per-page record goes (elements held by deferred renders,
		// render tokens, notices, image rects … — before, only some were cleared).
		step('ledger', () => this.ledger.dispose());
		step('bitmaps', () => this.baseBitmaps.clear()); // 释放缓存的底图 canvas
		// DOM listeners and views: the documents may be dead already.
		step('auto-explain', () => this.disposeAutoExplain?.());
		this.disposeAutoExplain = null;
		step('double-click', () => this.disposeOriginalDoubleClick?.());
		this.disposeOriginalDoubleClick = null;
		step('scroll intent', () => this.disposePdfScrollIntent?.());
		this.disposePdfScrollIntent = null;
		step('pdf events', () => this.disposePdfEvents?.());
		this.disposePdfEvents = null;
		step('text layer events', () => this.disposeTextLayerEvents?.());
		this.disposeTextLayerEvents = null;
		step('theme', () => this.disposeTheme?.());
		this.disposeTheme = null;
		step('visibility', () => this.disposeVisibility?.());
		this.disposeVisibility = null;
		step('overlay', () => this.overlay?.destroy());
		this.overlay = null;
		step('pane', () => this.pane?.destroy());
		this.pane = null;
		step('split', () => this.split?.destroy());
		this.split = null;
		logger.info(MODULE, `Session destroyed for tab ${this.reader.tabID}`);
	}
}
