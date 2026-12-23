/**
 * Per-page translation state and diagnostics (types only).
 *
 * 5.4: moved out of translationManager.ts so pageRun.ts can name them without
 * importing the manager (a type-only import cycle). translationManager.ts
 * re-exports them, so existing imports keep working.
 */
import type { PaperMirrorError, SourceBlock } from '../types/models';
import type { PageBlockDigest } from './pageBlockDigest';

export interface PageTranslationState {
	pageIndex: number;
	status: 'idle' | 'extracting' | 'translating' | 'done' | 'error' | 'no-text-layer';
	blocks: SourceBlock[];
	translations: Map<string, string>;
	error?: PaperMirrorError;
	fromCache?: boolean;
	/** When the 'extracting' phase began — guards against a stuck state. */
	extractingSince?: number;
	/**
	 * 页级诊断 (参照 retain-pdf translation_diagnostics): what this page's run
	 * actually cost. Feeds the 诊断导出 and the pane summary — screenshots stop
	 * being the only debugging channel.
	 */
	diagnostics?: PageDiagnostics;
	/**
	 * keep-origin 标记 (参照 retain-pdf dead-letter): block id → reason for
	 * blocks deliberately left in the original language — either the repair
	 * chain exhausted its budget ('unrecovered') or the segment failed twice
	 * before and is skipped to stop re-buying doomed requests
	 * ('repeated-failure'). 强制重译 clears the memory and tries again.
	 */
	keepOrigin?: Map<string, string>;
	/**
	 * 5.3: no request has completed for STALL_NOTICE_MS while this page is
	 * translating. The capsule says the service is slow (still waiting) long
	 * before the idle watchdog gives up at PAGE_IDLE_MS.
	 */
	stalled?: boolean;
	/**
	 * 5.0: 跨页整句降级为分栏翻译的段落(显示但不进缓存,下次打开重试整句)。
	 * 挂在页状态上而不是单次运行上: 压缩重译、单段重译、续跑都要看到它。
	 */
	provisional?: Set<string>;
	/**
	 * 5.2 (审核 C-P1-1 / E-1): 版面压缩重译的更短译文,只给原位排版显示用。
	 * 完整译文留在 translations 里,文章流、导出、复制、缓存和段落库都用它;
	 * 压缩稿不落盘。记下它压缩的是哪一版完整译文 —— 那一段被重译后自动失效。
	 */
	compressed?: Map<string, { full: string; text: string }>;
	/** 最近一次验收拒绝的原因 (仅原因码,无文本): validator | placeholder。 */
	rejectReasons?: Map<string, string>;
	rejectHistory?: Map<string, string[]>;
	/**
	 * 译文修订号 (2.8.2, 性能第三批): 每次 notify 之前算一遍译文指纹,内容
	 * **真的变了**才 +1。页视图据此决定要不要在译完之前先把已到的译文画上,
	 * 并保证同一修订版本只渲染一次。
	 *
	 * 为什么不用"已到块数": 原地重译(单块 replay、逐块补救、缓存回填)块数
	 * 不变而内容变了,按块数判会漏;同一批结果被重复通知时按块数判又会白
	 * 重建一次。指纹在 notify 这一处算,任何写入路径都自动被覆盖 —— 不必在
	 * 九个 `translations.set` 现场各记一次,漏一处就是一个不会报错的静默 bug。
	 */
	translationRevision?: number;
	/**
	 * 译文已可靠落进**页面缓存** (2.8.3, 性能第四批)。只有它为真的已完成页
	 * 才可能被卸掉完整内容 —— 卸一个没落盘的页就是丢掉唯一的一份译文。
	 * 有未译块或 keepOrigin 的页按设计不写页面缓存,于是永远不会被淘汰。
	 */
	cached?: boolean;
	/**
	 * 完整内容(blocks / translations)已被卸掉,只剩轻量状态 (2.8.3)。
	 * 用户翻回来时 `ensurePage` 重新抽取 + 读页面缓存复原,零 API 请求。
	 */
	evicted?: boolean;
	/**
	 * 逐块诊断摘要 (2.8.5, 导出方案 P0): 淘汰完整内容**之前**拍下的定长明细。
	 * 只含枚举与计数,没有原文/译文/异常原文。有了它,被卸掉内容的页在诊断里
	 * 仍然有逐块状态 —— "空块表"不再需要靠猜是"这页没内容"还是"省内存省掉了"。
	 */
	blockDigest?: PageBlockDigest;
	/**
	 * 这一页的块是走哪条抽取路径产出的 (2.8.5, 导出方案 P0):
	 * chars(fork 字符流)/ text-layer(渲染文本层)/ plain-text(PDFWorker 纯文本)/
	 * rendered-recovery(超时后的当前页兜底)。语料重解析若走上另一条路径,
	 * 这是唯一能说清"为什么结构对不上"的字段 —— 此前根本没有记录。
	 */
	extractPath?: string;
}

/**
 * 一个翻译请求的时序切片 (2.11.0)。
 *
 * 2.11.1 起多一个 `provider`。这是这一组里**唯一**的字符串,理由要写清楚:
 * 2.11.0 的真机数据把「慢在等名额还是等服务端」答了 —— `gateMs` 在每个请求上
 * 都是 0 或 1,全部时间在 `sendMs`。但随之而来的问题现有字段仍答不了:
 * 快页(约 5300–9200 字符/秒)与慢页(约 515–585 字符/秒)差 **十几倍**,
 * 而快页的 5 个请求**一个都没报 token 用量**(`usageMissing: 5` 正好等于它们),
 * 同时 `engineRotations: 0`。是不是同一个引擎在服务,现在完全看不出来。
 *
 * 服务商 id 是枚举(`openai` / `bing-free` / `deepseek` …),不是端点、不是
 * 密钥、不是模型参数 —— summary 里本来就按 id 导出引擎清单。为防它日后变成
 * 一个什么都能塞的字段,privacy 闸对它做形状校验:只允许小写字母、数字和连字符。
 */
export interface RequestTiming {
	gateMs: number;
	sendMs: number;
	inFlightAtStart: number;
	foreground: boolean;
	attempt: number;
	blocks: number;
	chars: number;
	/** 服务商 id 枚举(非端点/非密钥);池只有一个成员时同样如实写出。 */
	provider: string;
	/** 本次请求时刻的池大小 —— 1 表示根本没走按页分配。 */
	poolSize: number;
}

export interface PageDiagnostics {
	/** 逻辑批次数 (预算闸口径)。 */
	requests: number;
	/** 实际发出的 HTTP 尝试数,含请求级重试 (2.7.5);旧记录缺省。 */
	attempts?: number;
	salvage: number;
	rateLimited: number;
	timeouts: number;
	segmentHits: number;
	durationMs: number;
	fromCache: boolean;
	/** 占位符注册表 (1.1.2 诊断闭环): 本页签发 token 总数与校验拒绝次数。 */
	placeholderTokens?: number;
	placeholderRejected?: number;
	/** API token 用量 (2.7.0, 审核 F-2): 本页全部请求(含压缩重试/补救)的
	 *  服务商报告值之和;服务商不报用量时缺省。纯计数。 */
	inputTokens?: number;
	outputTokens?: number;
	cachedInputTokens?: number;
	/**
	 * 时序三件套 (2.8.4, 性能第五批: 先量再改)。全是毫秒,不含任何文本。
	 *   queuedMs        从 ensurePage 被调用到调度器真正把这页跑起来 —— 当前页
	 *                   的"排队时间",它大说明并发/优先级有问题,不是模型慢。
	 *   extractMs       PDF 抽取耗时(不占服务商槽位,但会拖住首字)。
	 *   firstTextMs     从这页开始跑到**第一块译文到手** —— 这才是用户等待
	 *                   "第一个中文字"的时间;durationMs 是整页译完的时间。
	 * 三个数字合起来才回答得了"慢在哪一段",单看 durationMs 回答不了。
	 */
	queuedMs?: number;
	extractMs?: number;
	firstTextMs?: number;
	/**
	 * 请求级时序 (2.11.0, 真机第十一轮)。
	 *
	 * 2.10.2 的数据把一个缺口摆出来了:同一档输入大小的页,翻译阶段耗时
	 * 从 **248 ms 到 28136 ms** —— 差 113 倍,而 `queuedMs` 在每一个慢页上
	 * **都是 0**、`rateLimited` 和 `timeouts` 全是 0。
	 *
	 * 问题是 `queuedMs` 量的是"从 ensurePage 到调度器把这页跑起来",
	 * **不含请求闸的等待** —— `requestGate.run` 在 try 之前 await 取名额,
	 * 那一段时间此前谁也没记。于是「等名额」「等服务端」这两件事,
	 * 现有字段一个也分不开,113 倍的差异无从归因。
	 *
	 *   gateMs           在请求闸里等名额的时间
	 *   sendMs           拿到名额之后到响应回来的时间(真正的服务端往返)
	 *   inFlightAtStart  出手**之前**本 lane 上已有几个在飞
	 *   foreground       是不是当前页(前台有保留槽位,背景预取没有)
	 *   attempt          第几次尝试(0 是首次;重试会再记一条)
	 *   blocks / chars   这一批喂进去多少块、多少字符
	 *
	 * 纯观测:不改名额怎么给、给几个、等多久。
	 */
	requestTimings?: RequestTiming[];
	/**
	 * 抽取内部分段 (2.8.15, 真机第二轮)。`extractMs` 是个总数,回答不了"等在哪"。
	 * 实测 30 页里 15 页 extractMs 在 0.8–2.6 秒,而这些页**一次请求都没发**
	 * (`requests: 0, fromCache: true`)—— 慢在本地,不在网络;同一条路最快的页
	 * 只要 14 ms,所以那 2.6 秒是**等**,不是算。这几个数字把"等 PDFWorker 的
	 * char 流"(charsPathMs)、"等 PDF.js 把文本层渲染稳定"(textLayerWaitMs)
	 * 与"我们自己的 CPU 建块"(buildMs)分开 —— 不分开就只能猜该优化哪一边。
	 * 纯毫秒,不含任何文本。
	 */
	extractPhases?: {
		obstaclesMs: number;
		/** Path 1 was removed in TRACE 6.0 (B3); older diagnostics still have it. */
		charsPathMs?: number;
		textContentMs?: number;
		textLayerMs: number;
		textLayerWaitMs?: number;
		plainTextMs: number;
		buildMs: number;
		/** 5.0: 旋转排版正文字符数(旋转表格保留原文)。 */
		rotatedTextChars?: number;
		/**
		 * 5.5 结构置信度(影子模式,只进诊断;都是数字):等级 0 高 / 1 中 / 2 低;
		 * 总分;各信号次数;可疑块数。见 structureConfidence.ts。
		 */
		structureLevel?: number;
		structurePoints?: number;
		structureConflictBreaks?: number;
		structureBreaks?: number;
		structureFragments?: number;
		structureGiants?: number;
		structureCrossGutter?: number;
		structureOverImage?: number;
		structureOddChars?: number;
		structureNoStyle?: number;
		structureSuspects?: number;
		/** 5.0 全篇样式(数字,见 ExtractPhases)。 */
		documentStyleState?: number;
		documentStyleMs?: number;
		documentBodyPt?: number;
		referencesFirstPage?: number;
		referencesLastPage?: number;
	};
}
