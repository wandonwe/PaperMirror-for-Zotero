/**
 * The consolidated status capsule — one bottom-right widget shared by both
 * 覆盖原文 (on-page overlay) and 对照翻译 (side pane) modes.
 *
 * It shows a REAL progress ring (never a fake infinite spin), the current page
 * position, honest per-page translate/place counts, and distinct end states
 * (done / partial / failed / cancelled).
 *
 * Interaction uses REAL stacked DOM hit layers (no click-distance guessing):
 *   - center button (over the %) → 刷新本页 (re-translate current page);
 *   - ring outer arc → progress display only, never clickable;
 *   - text body → 收起 (collapse to just the ring);
 *   - collapsed ring square (≥56px) → 展开 (re-expand), via the capsule's own
 *     click handler that fires only while collapsed;
 *   - right-hand button → contextual ■停止 / 重试 / 查看 / 关闭.
 *
 * Pure DOM + a tiny state machine; the host (overlay vs pane) only supplies the
 * document and the container to mount into, so both surfaces look identical.
 */
import { getString } from '../utils/l10n';

export type OverlayPhase = 'idle' | 'translating' | 'laying-out' | 'done' | 'partial' | 'failed' | 'cancelled' | 'notice';

export interface OverlayProgress {
	phase: OverlayPhase;
	/** Which task this is — translation (default) or PDF export. */
	task?: 'translation' | 'export';
	/** 1-based current page and document page count (position, not a doc-wide bar). */
	currentPage: number;
	totalPages: number;
	/** Per-CURRENT-page segment counts. */
	segTotal: number;
	segTranslated: number;
	segPlaced: number;
	/** Segments that should have translated but were kept original. */
	kept: number;
	/** For the failed phase, or a task-specific label (e.g. export). */
	message?: string;
	/**
	 * Whether a `failed` state offers a 重试 button. Translation failures are
	 * retryable (retry = re-translate the page); a save-note / copy / open
	 * failure is NOT — offering "重试" there would wrongly re-translate. Default
	 * (undefined) is retryable, i.e. translation.
	 */
	retryable?: boolean;
	/** 5.0: a page-level remark shown under the result (e.g. a rotated table kept original). */
	note?: string;
	/** 5.3: translating, but no request has completed for a while (STALL_NOTICE_MS). */
	stalled?: boolean;
	/** 5.3: the translation service's display name, for the stalled line. */
	provider?: string;
}

/** 5.0: the remark for a page whose rotated table is kept in the source language. */
/** Capsule note for a page whose rotated table keeps the original (localized at call time). */
export function rotatedTableNote(): string {
	return getString('papermirror-capsule-rotated-table');
}

/** Resting state must retain placement failures after an active task disappears. */
export function idleProgressFor(
	currentPage: number,
	totalPages: number,
	translated: boolean,
	placement?: { placed: number; kept: number; segTotal: number },
	note?: string
): OverlayProgress {
	const extra = note ? { note } : {};
	if (placement && placement.kept > 0) {
		return {
			phase: 'partial',
			currentPage,
			totalPages,
			segTotal: placement.segTotal,
			segTranslated: placement.segTotal,
			segPlaced: placement.placed,
			kept: placement.kept,
			...extra
		};
	}
	return { phase: 'idle', currentPage, totalPages, segTotal: 0, segTranslated: translated ? 1 : 0, segPlaced: 0, kept: 0, ...extra };
}

export interface CapsuleAction {
	kind: 'cancel' | 'retry' | 'view' | 'close';
	label: string;
	title?: string;
}

/**
 * Priority of a task competing for the single capsule, highest wins. Several
 * tasks can be live at once (a page translating WHILE a PDF exports); the
 * capsule shows the most important one instead of whichever updated last, so
 * export and translation no longer overwrite each other's status. Order:
 *   failed > active export > partial > active translation > done > cancelled.
 */
export function taskPriority(m: OverlayProgress): number {
	const active = m.phase === 'translating' || m.phase === 'laying-out';
	if (m.phase === 'failed') {
		return 500;
	}
	// A transient success flash (copied / saved / cache cleared) is a direct
	// response to something the user just clicked — show it over everything but a
	// failure, then it auto-clears back to whatever was underneath.
	if (m.phase === 'notice') {
		return 450;
	}
	if (m.phase === 'partial') {
		return 350;
	}
	if (m.task === 'export') {
		return active ? 400 : 150;
	}
	if (active) {
		return 300;
	}
	return m.phase === 'done' ? 120 : 110; // done / cancelled
}

export interface CapsuleState {
	phase: OverlayPhase;
	glyph: 'ring' | 'check' | 'warn' | 'error' | 'dot' | 'stop' | 'refresh';
	indeterminate?: boolean;
	fraction: number | null;
	main: string;
	sub?: string;
	action?: CapsuleAction;
	autoHideMs?: number;
	/**
	 * 5.3: what a screen reader announces for this state (undefined = nothing).
	 * Set by setProgress via capsuleSpeech; the capsule speaks only when it
	 * changes, so per-chunk count updates never flood the reader.
	 */
	speech?: string;
}

export interface CapsuleCallbacks {
	onCancel?: () => void;
	onRetry?: () => void;
	onViewPartial?: () => void;
	/** The × on a persistent (failed) state — dismiss the owning task. */
	onDismiss?: () => void;
	/** Clicking the ring re-translates the current page. */
	onRefreshRing?: () => void;
	/**
	 * The user collapsed/expanded the capsule. The session owns this state and
	 * mirrors it to the OTHER surface's capsule, so collapsing in 覆盖原文 stays
	 * collapsed after switching to 对照翻译 (and vice-versa).
	 */
	onCollapsedChange?: (collapsed: boolean) => void;
}

export const CAPSULE_CLASS = 'pm-status-capsule';

export const CAPSULE_CSS = `
/* 5.3: screen-reader-only live regions (never drawn). */
.${CAPSULE_CLASS} .pm-sr-only {
	position: absolute !important;
	width: 1px !important;
	height: 1px !important;
	margin: -1px !important;
	padding: 0 !important;
	border: 0 !important;
	overflow: hidden !important;
	clip: rect(0 0 0 0) !important;
	clip-path: inset(50%) !important;
	white-space: nowrap !important;
}
.${CAPSULE_CLASS} {
	/* Ring colour is SEMANTIC — it means a state, never a provider or a random
	   per-page hue. Centralised as variables so every arc rule reads from here. */
	--pm-ring-active: #6c9bff;   /* 识别/翻译中 — 蓝 */
	--pm-ring-layout: #8b7cf6;   /* 排版适配中 — 紫 */
	--pm-ring-done: #37c871;     /* 完成 — 绿 */
	--pm-ring-partial: #f5a623;  /* 部分完成，有内容保留原文 — 橙 */
	--pm-ring-failed: #ff6b6b;   /* 失败，需用户处理 — 红 */
	--pm-ring-stopped: #8b93a1;  /* 用户主动停止 — 灰 */
	--pm-ring-idle: #748096;     /* 空闲常驻，可点击刷新 — 深灰蓝 */
	--pm-ring-track: rgba(255, 255, 255, .16); /* 未完成部分的底部轨道 */
	position: fixed;
	right: 22px;
	bottom: 22px;
	z-index: 2147483000;
	display: flex;
	align-items: center;
	gap: 10px;
	width: 260px;
	min-height: 56px;
	box-sizing: border-box;
	padding: 10px 12px;
	border-radius: 16px;
	background: rgba(24, 26, 31, .9);
	color: #eef1f5;
	font: 12px/1.35 -apple-system, "PingFang SC", "Segoe UI", system-ui, sans-serif;
	box-shadow: 0 6px 22px rgba(0, 0, 0, .28);
	transition: opacity .18s ease, width .18s ease, height .18s ease;
	user-select: none;
}
.${CAPSULE_CLASS}[data-pm-hidden="true"] { opacity: 0; pointer-events: none; }
/* Ring = two REAL DOM hit layers, no distance-guessing:
   - .pm-ring-progress (the SVG) only DRAWS progress; pointer-events: none.
   - .pm-ring-refresh (center button, on top) = 刷新本页; stops propagation.
   - .pm-ring-shell (the square behind) = 展开; the capsule's own click handles it. */
.${CAPSULE_CLASS} .pm-ring-shell {
	position: relative;
	flex: 0 0 auto;
	width: 34px;
	height: 34px;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 12px;
	transition: width .18s ease, height .18s ease, background .15s ease;
}
.${CAPSULE_CLASS} .pm-ring-progress {
	position: absolute;
	top: 50%;
	left: 50%;
	width: 34px;
	height: 34px;
	transform: translate(-50%, -50%) rotate(-90deg);
	pointer-events: none; /* 外圈只显示进度，不承担点击 */
}
.${CAPSULE_CLASS} .pm-ring-progress circle { fill: none; stroke-width: 3.5; }
.${CAPSULE_CLASS} .pm-track { stroke: var(--pm-ring-track); }
.${CAPSULE_CLASS} .pm-arc { stroke: var(--pm-ring-active); stroke-linecap: round; transition: stroke-dashoffset .3s ease, stroke .2s ease; }
/* Center button = 刷新本页. FULLY reset the native <button> (appearance/margin/
   min-width/text-align/text-indent/box-sizing) so no host default shifts the %,
   and make it a full 34×34 disc concentric with the SVG — "100%" never overflows
   a too-narrow button. The % lives in an independent .pm-ring-label span that
   handles the visual centering, so button text layout can't nudge it. */
.${CAPSULE_CLASS} .pm-ring-refresh {
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	width: 34px;
	height: 34px;
	margin: 0;
	padding: 0;
	min-width: 0;
	box-sizing: border-box;
	-webkit-appearance: none;
	appearance: none;
	border: 0;
	border-radius: 50%;
	background: transparent;
	color: inherit;
	font: 600 11px/1 -apple-system, "PingFang SC", "Segoe UI", system-ui, sans-serif;
	text-align: center;
	text-indent: 0;
	cursor: pointer;
	transition: background .15s ease;
}
.${CAPSULE_CLASS} .pm-ring-refresh:hover { background: rgba(255, 255, 255, .16); }
.${CAPSULE_CLASS} .pm-ring-label {
	position: absolute;
	inset: 0;
	display: grid;
	place-items: center;
	pointer-events: none;
	color: #eef1f5; /* the % is ALWAYS white — never tinted by the ring colour,
	                   so orange/red small text stays readable */
}
.${CAPSULE_CLASS} .pm-body { flex: 1 1 auto; min-width: 0; cursor: pointer; }
.${CAPSULE_CLASS} .pm-main { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${CAPSULE_CLASS} .pm-sub { margin-top: 2px; opacity: .72; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${CAPSULE_CLASS} .pm-action {
	flex: 0 0 auto;
	display: flex;
	align-items: center;
	justify-content: center;
	min-width: 26px;
	height: 26px;
	padding: 0 8px;
	border: none;
	border-radius: 8px;
	background: rgba(255, 255, 255, .08);
	color: #eef1f5;
	font: inherit;
	cursor: pointer;
}
/* The stop button is only RED on hover — a warning at the moment of intent, not
   a permanently alarming red sitting in the corner. */
.${CAPSULE_CLASS} .pm-action:hover { color: #fff; background: rgba(255, 107, 107, .24); }
/* Collapsed: SAME 56×56 outer size as the expanded capsule's height — no more
   padding:6px + shell:56 = 68px jump. The shell fills the 56 square (easy hit
   target), the SVG stays 34×34 so the RING itself does not grow; only the
   clickable background does. */
.${CAPSULE_CLASS}[data-pm-collapsed="true"] {
	width: 56px;
	height: 56px;
	min-height: 56px;
	padding: 0;
	gap: 0;
	cursor: pointer;
}
.${CAPSULE_CLASS}[data-pm-collapsed="true"] .pm-ring-shell { width: 56px; height: 56px; cursor: pointer; }
.${CAPSULE_CLASS}[data-pm-collapsed="true"] .pm-ring-shell:hover { background: rgba(255, 255, 255, .1); }
.${CAPSULE_CLASS}[data-pm-collapsed="true"] .pm-body,
.${CAPSULE_CLASS}[data-pm-collapsed="true"] .pm-action { display: none; }
.${CAPSULE_CLASS}[data-pm-phase="translating"] .pm-arc { stroke: var(--pm-ring-active); }
.${CAPSULE_CLASS}[data-pm-phase="laying-out"] .pm-arc { stroke: var(--pm-ring-layout); }
.${CAPSULE_CLASS}[data-pm-phase="done"] .pm-arc { stroke: var(--pm-ring-done); }
.${CAPSULE_CLASS}[data-pm-phase="partial"] .pm-arc { stroke: var(--pm-ring-partial); }
.${CAPSULE_CLASS}[data-pm-phase="failed"] .pm-arc { stroke: var(--pm-ring-failed); }
.${CAPSULE_CLASS}[data-pm-phase="cancelled"] .pm-arc { stroke: var(--pm-ring-stopped); }
.${CAPSULE_CLASS}[data-pm-phase="idle"] .pm-arc { stroke: var(--pm-ring-idle); }
.${CAPSULE_CLASS}[data-pm-phase="notice"] .pm-arc { stroke: var(--pm-ring-done); }
.${CAPSULE_CLASS}[data-pm-indeterminate="true"] .pm-ring-progress { animation: pm-capsule-spin 1s linear infinite; }
@keyframes pm-capsule-spin { to { transform: translate(-50%, -50%) rotate(360deg); } }
`;

/** Map a progress model to the capsule's normalized state and final 文案. */
export function capsuleStateFor(m: OverlayProgress): CapsuleState {
	if (m.task === 'export') {
		return exportStateFor(m);
	}
	const pagePos = getString('papermirror-capsule-page-pos', { page: m.currentPage, total: m.totalPages });
	const counts = getString('papermirror-capsule-counts', { translated: m.segTranslated, placed: m.segPlaced, total: m.segTotal });
	// Combined progress across BOTH halves of the work — translation is the
	// first 50%, placement the second — so the ring climbs 0→100% smoothly and
	// never resets to 0% when a fully-translated page enters the layout phase.
	const combined = m.segTotal > 0 ? (m.segTranslated + m.segPlaced) / (m.segTotal * 2) : null;
	switch (m.phase) {
		case 'idle':
			// The persistent resting state: the capsule never fully disappears,
			// it settles into a bottom-right ring. If this page has already been
			// translated we show a ✓ over a full ring; if it never has, a ↻ that
			// invites 刷新本页. No auto-hide, no right-hand action. (segTranslated
			// is used as a 0/1 "page already translated" flag by idleCapsuleState.)
			return m.segTranslated > 0
				? { phase: m.phase, glyph: 'check', fraction: 1, main: getString('papermirror-capsule-page-done'), ...(m.note ? { sub: m.note } : {}) }
				: { phase: m.phase, glyph: 'refresh', fraction: null, main: getString('papermirror-capsule-click-ring') };
		case 'translating':
			// True stage text (audit: "不能从开始到结束都显示正在翻译"):
			// no blocks yet = the PDF is still being READ; with blocks = 翻译中,
			// counts live in the sub line.
			return {
				phase: m.phase,
				glyph: 'ring',
				indeterminate: m.segTotal <= 0,
				fraction: combined,
				main: m.segTotal > 0
					? getString('papermirror-capsule-translating', { pos: pagePos })
					: getString('papermirror-capsule-reading', { pos: pagePos }),
				sub: m.stalled
					? `${m.segTotal > 0 ? `${counts} · ` : ''}${getString('papermirror-capsule-slow', { provider: m.provider ?? '' })}`
					: m.segTotal > 0
					? counts
					: getString('papermirror-capsule-reading-text'),
				// ■ (stop), not a pause glyph — the backend cancels and restarts,
				// there is no pause/resume.
				action: { kind: 'cancel', label: '■', title: getString('papermirror-capsule-stop') }
			};
		case 'laying-out':
			return {
				phase: m.phase,
				glyph: 'ring',
				// Placement/compress has no incremental counter yet: animate the
				// ring instead of freezing it at 50% until the one-shot commit
				// (the audit's "进度环 50% 封顶读数冻结" item).
				indeterminate: m.segPlaced <= 0,
				fraction: combined,
				main: getString('papermirror-capsule-fitting', { pos: pagePos }),
				sub: counts,
				action: { kind: 'cancel', label: '■', title: getString('papermirror-capsule-stop') }
			};
		case 'done':
			return {
				phase: m.phase,
				glyph: 'check',
				fraction: 1,
				main: getString('papermirror-capsule-done-page', { page: m.currentPage }),
				...(m.note ? { sub: m.note } : {}),
				autoHideMs: 2000
			};
		case 'partial':
			return {
				phase: m.phase,
				glyph: 'warn',
				fraction: combined,
				main: getString('papermirror-capsule-kept', { page: m.currentPage, kept: m.kept }),
				sub: m.note ? `${counts} · ${m.note}` : counts,
				action: { kind: 'view', label: getString('papermirror-capsule-view'), title: getString('papermirror-capsule-view-tip') }
			};
		case 'failed':
			return {
				phase: m.phase,
				glyph: 'error',
				fraction: null,
				main: m.message ?? getString('papermirror-capsule-failed'),
				// Retry re-translates the page, so it is only offered for
				// translation failures — never for save/copy/open failures.
				action: m.retryable === false
					? { kind: 'close', label: '×', title: getString('papermirror-capsule-close') }
					: { kind: 'retry', label: getString('papermirror-capsule-retry'), title: getString('papermirror-capsule-retry-tip') }
			};
		case 'cancelled':
			return { phase: m.phase, glyph: 'stop', fraction: null, main: getString('papermirror-capsule-stopped'), autoHideMs: 2600 };
		case 'notice':
			// Transient success flash — copied / saved / cache cleared. A ✓ over a
			// full green ring, auto-hides. The single capsule is now the ONLY
			// notification surface; there is no separate bottom toast.
			return { phase: m.phase, glyph: 'check', fraction: 1, main: m.message ?? getString('papermirror-capsule-done'), autoHideMs: 1900 };
	}
}

/**
 * 5.3: the announcement for a progress state. Stage and page changes, the
 * slow-service notice and outcomes are spoken; running counts are not (they
 * change every chunk), and neither is the resting ring.
 */
export function capsuleSpeech(m: OverlayProgress, state: CapsuleState): string | undefined {
	if (m.phase === 'idle') return undefined;
	if (m.task === 'export') {
		return state.phase === 'translating' ? getString('papermirror-capsule-pdf-running') : state.main;
	}
	if (m.phase === 'translating' || m.phase === 'laying-out') {
		return m.stalled ? `${state.main}. ${getString('papermirror-capsule-slow', { provider: m.provider ?? '' })}` : state.main;
	}
	return state.sub ? `${state.main}. ${state.sub}` : state.main;
}

/** Export task states (whole-PDF export runs through the same capsule). */
function exportStateFor(m: OverlayProgress): CapsuleState {
	const pct = m.segTotal > 0 ? Math.max(0, Math.min(1, m.segPlaced / m.segTotal)) : null;
	switch (m.phase) {
		case 'done':
			return { phase: 'done', glyph: 'check', fraction: 1, main: m.message ?? getString('papermirror-capsule-pdf-done'), autoHideMs: 2200 };
		case 'failed':
			return {
				phase: 'failed',
				glyph: 'error',
				fraction: null,
				main: m.message ?? getString('papermirror-capsule-pdf-failed'),
				action: { kind: 'close', label: '×', title: getString('papermirror-capsule-close') }
			};
		case 'cancelled':
			return { phase: 'cancelled', glyph: 'stop', fraction: null, main: getString('papermirror-capsule-pdf-stopped'), autoHideMs: 2200 };
		default:
			return {
				phase: 'translating',
				glyph: 'ring',
				indeterminate: pct == null,
				fraction: pct,
				main: m.message ?? getString('papermirror-capsule-pdf-running')
			};
	}
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A single status capsule mounted into a host document/container. */
export class StatusCapsule {
	private collapsed = false;
	private last: CapsuleState | null = null;
	/**
	 * 本实例拥有的胶囊元素 (2.0.8, 审核 P2-9)。此前按类名在**整个主窗口
	 * document** 里查找 —— 对照模式下同窗口两个阅读标签的 pane 共享同一
	 * document,会话 B 的 render() 永远命中会话 A 先建的胶囊,把 B 的进度
	 * 画进 A 的视图,B 自己没有胶囊,重试/取消按钮作用错文档。每个实例
	 * 现在持有自己的元素引用,查找不再越出宿主。
	 */
	private el: HTMLElement | null = null;
	/** 5.3: the last announcement, so an unchanged state is not spoken again. */
	private lastSpeech: string | undefined;

	constructor(
		private getHost: () => { doc: Document; container: HTMLElement } | null,
		private callbacks: CapsuleCallbacks = {},
		private ensureStyle?: (doc: Document) => void
	) {}

	setProgress(model: OverlayProgress | null): void {
		if (!model) {
			this.hide();
			return;
		}
		const state = capsuleStateFor(model);
		this.render({ ...state, speech: capsuleSpeech(model, state) });
	}

	/** Re-paint the last state (after a host redraw that may have dropped it). */
	reassert(): void {
		if (this.last) {
			this.render(this.last);
		}
	}

	hide(): void {
		this.last = null;
		this.lastSpeech = undefined; // the same failure later is announced again
		try {
			this.el?.setAttribute('data-pm-hidden', 'true'); // P2-9: 只动自己的胶囊
		}
		catch {
			// host gone
		}
	}

	remove(): void {
		this.last = null;
		try {
			this.el?.remove(); // P2-9: 绝不按类名横扫整个 document
			this.el = null;
		}
		catch {
			// host gone
		}
	}

	private render(state: CapsuleState): void {
		this.last = state;
		const host = this.getHost();
		if (!host) {
			return;
		}
		const { doc, container } = host;
		try {
			this.ensureStyle?.(doc);
			// P2-9: 复用**本实例**的元素,不按类名查 document。宿主切换(覆盖层
			// ↔ 面板,parentElement 随之不同)或元素被外部清走时重建并挂到当前
			// 宿主 —— parentElement !== container 同时覆盖「换文档」与「被移除」。
			let el = this.el;
			if (!el || el.parentElement !== container) {
				el?.remove();
				el = this.build(doc);
				container.appendChild(el);
				this.el = el;
			}
			el.removeAttribute('data-pm-hidden');
			el.setAttribute('data-pm-phase', state.phase);
			this.applyCollapsed(el, this.collapsed);
			el.setAttribute('data-pm-indeterminate', String(!!state.indeterminate));

			const C = 2 * Math.PI * 15;
			const arc = el.querySelector('.pm-arc') as SVGElement | null;
			if (arc) {
				arc.setAttribute('stroke-dasharray', String(C));
				const frac = state.indeterminate || state.fraction == null ? 0.25 : Math.max(0, Math.min(1, state.fraction));
				arc.setAttribute('stroke-dashoffset', String(C * (1 - frac)));
			}
			// The %/glyph lives in the center 刷新 button's label span (so hovering
			// the center reads "重新翻译本页" and clicking it re-translates, while
			// the span keeps the number optically centred).
			const label = el.querySelector('.pm-ring-label');
			if (label) {
				label.textContent = state.glyph === 'check' ?
					'✓'
					: state.glyph === 'warn' || state.glyph === 'error' ?
					'!'
					: state.glyph === 'stop' ?
					'—'
					: state.glyph === 'refresh' ?
					'↻'
					: (!state.indeterminate && state.fraction != null && state.phase !== 'done')
					? `${Math.round(Math.max(0, Math.min(1, state.fraction)) * 100)}%`
					: '';
			}
			const main = el.querySelector('.pm-main');
			if (main) {
				main.textContent = state.main;
			}
			const sub = el.querySelector('.pm-sub') as HTMLElement | null;
			if (sub) {
				sub.textContent = state.sub ?? '';
				sub.style.display = state.sub ? '' : 'none';
			}
			const action = el.querySelector('.pm-action') as HTMLButtonElement | null;
			if (action) {
				if (state.action) {
					action.style.display = '';
					action.textContent = state.action.label;
					action.title = state.action.title ?? state.action.label;
					// 5.3: "■" / "×" are glyphs; screen readers get the words.
					action.setAttribute('aria-label', state.action.title ?? state.action.label);
					action.onclick = (e) => {
						e.preventDefault();
						e.stopPropagation();
						this.runAction(state.action!.kind);
					};
				}
				else {
					action.style.display = 'none';
					action.onclick = null;
				}
			}
			this.announce(el, state);
			// Lifecycle (auto-hide of done/cancelled) is owned by the caller's
			// task queue, not the capsule — so a finished task can't hide another
			// task that is still running.
		}
		catch {
			// host may be mid-teardown
		}
	}

	/**
	 * 5.3: speak through visually hidden live regions — polite for progress and
	 * results, assertive for failures — and only when the announcement changes.
	 */
	private announce(el: HTMLElement, state: CapsuleState): void {
		const speech = state.speech;
		if (!speech || speech === this.lastSpeech) return;
		this.lastSpeech = speech;
		const urgent = state.phase === 'failed';
		const target = el.querySelector(urgent ? '.pm-sr-alert' : '.pm-sr-status');
		const other = el.querySelector(urgent ? '.pm-sr-status' : '.pm-sr-alert');
		if (other) other.textContent = '';
		if (target) target.textContent = speech;
	}

	private build(doc: Document): HTMLElement {
		const el = doc.createElement('div');
		el.className = CAPSULE_CLASS;
		// 5.3: screen-reader announcements; not drawn.
		const status = doc.createElement('span');
		status.className = 'pm-sr-only pm-sr-status';
		status.setAttribute('role', 'status');
		status.setAttribute('aria-live', 'polite');
		status.setAttribute('aria-atomic', 'true');
		const alert = doc.createElement('span');
		alert.className = 'pm-sr-only pm-sr-alert';
		alert.setAttribute('role', 'alert');
		alert.setAttribute('aria-live', 'assertive');
		alert.setAttribute('aria-atomic', 'true');
		el.appendChild(status);
		el.appendChild(alert);

		// --- ring layer: two real DOM hit zones stacked, no geometry guessing ---
		const shell = doc.createElement('div');
		shell.className = 'pm-ring-shell';
		const svg = doc.createElementNS(SVG_NS, 'svg');
		svg.setAttribute('class', 'pm-ring-progress');
		svg.setAttribute('viewBox', '0 0 34 34');
		svg.setAttribute('aria-hidden', 'true'); // decorative; the live regions speak
		const track = doc.createElementNS(SVG_NS, 'circle');
		track.setAttribute('class', 'pm-track');
		track.setAttribute('cx', '17');
		track.setAttribute('cy', '17');
		track.setAttribute('r', '15');
		const arc = doc.createElementNS(SVG_NS, 'circle');
		arc.setAttribute('class', 'pm-arc');
		arc.setAttribute('cx', '17');
		arc.setAttribute('cy', '17');
		arc.setAttribute('r', '15');
		svg.appendChild(track);
		svg.appendChild(arc);
		// Center button (on top of the ring) = 刷新本页. It stops the click from
		// reaching the capsule's expand handler, so 刷新 never doubles as 展开.
		const refresh = doc.createElement('button');
		refresh.className = 'pm-ring-refresh';
		refresh.type = 'button';
		refresh.title = getString('papermirror-capsule-retranslate-page');
		// 5.3: its visible text is "42%" / "✓"; name it by what it does.
		refresh.setAttribute('aria-label', getString('papermirror-capsule-retranslate-page'));
		// The % text is an independent span so button text-layout quirks across
		// platforms can never nudge it off the ring's geometric centre.
		const label = doc.createElement('span');
		label.className = 'pm-ring-label';
		label.setAttribute('aria-hidden', 'true');
		refresh.appendChild(label);
		refresh.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.callbacks.onRefreshRing?.();
		});
		shell.appendChild(svg);
		shell.appendChild(refresh);

		// --- text body = 点击收起 (only present when expanded) ---
		const body = doc.createElement('div');
		body.className = 'pm-body';
		body.title = getString('papermirror-capsule-collapse');
		const main = doc.createElement('div');
		main.className = 'pm-main';
		const sub = doc.createElement('div');
		sub.className = 'pm-sub';
		body.appendChild(main);
		body.appendChild(sub);
		body.addEventListener('click', (e) => {
			e.stopPropagation();
			this.userSetCollapsed(el, true);
		});

		// --- right action (stop / retry / view / close) ---
		const action = doc.createElement('button');
		action.className = 'pm-action';
		action.type = 'button';

		// The capsule expands when collapsed: clicking the big square ring
		// background (anything that isn't the center button) bubbles up to here.
		// When already expanded this is a no-op, so the ring edge never collapses
		// by accident — collapsing is the text body's job.
		el.addEventListener('click', () => {
			if (this.collapsed) {
				this.userSetCollapsed(el, false);
			}
		});

		el.appendChild(shell);
		el.appendChild(body);
		el.appendChild(action);
		return el;
	}

	/**
	 * Session-driven (silent) collapse setter. The session owns the shared
	 * collapsed state and mirrors it onto BOTH surfaces' capsules; this applies
	 * it WITHOUT echoing onCollapsedChange back (which would loop).
	 */
	setCollapsed(collapsed: boolean): void {
		this.collapsed = collapsed;
		const el = this.currentEl();
		if (el) {
			this.applyCollapsed(el, collapsed);
		}
	}

	isCollapsed(): boolean {
		return this.collapsed;
	}

	private currentEl(): HTMLElement | null {
		return this.el; // P2-9: 本实例的元素,绝不越出宿主查别的会话的胶囊
	}

	/** DOM-only: reflect collapsed state + keep the ring shell tooltip honest. */
	private applyCollapsed(el: HTMLElement, collapsed: boolean): void {
		this.collapsed = collapsed;
		el.setAttribute('data-pm-collapsed', String(collapsed));
		const shell = el.querySelector('.pm-ring-shell') as HTMLElement | null;
		if (shell) {
			shell.title = collapsed ? getString('papermirror-capsule-expand') : '';
		}
	}

	/** A user gesture toggled collapse → apply AND notify the session to mirror it. */
	private userSetCollapsed(el: HTMLElement, collapsed: boolean): void {
		this.applyCollapsed(el, collapsed);
		this.callbacks.onCollapsedChange?.(collapsed);
	}

	private runAction(kind: CapsuleAction['kind']): void {
		if (kind === 'cancel') {
			this.callbacks.onCancel?.();
		}
		else if (kind === 'retry') {
			this.callbacks.onRetry?.();
		}
		else if (kind === 'view') {
			this.callbacks.onViewPartial?.();
		}
		else if (this.callbacks.onDismiss) {
			this.callbacks.onDismiss();
		}
		else {
			this.hide();
		}
	}
}
