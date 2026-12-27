/**
 * TRACE 6.0 (iOS M4c): tapping a paragraph. There is no hover on a phone, so
 * the plugin's hover ways to check a translation (the original in place, the
 * tooltip with the source text, the kept-original mark's reason) become one
 * tap: the paragraph shows its original in place and the app opens a sheet
 * with the original and the translation side by side, selectable.
 */

export type TapKind = 'translated' | 'unfit' | 'failed' | 'original';

export interface TapCandidate {
	id: string;
	left: number;
	top: number;
	width: number;
	height: number;
}

/** The paragraph under a point: the smallest box that holds it (a cell inside a table, not the table). */
export function pickBlock<T extends TapCandidate>(candidates: readonly T[], x: number, y: number, slop = 4): T | undefined {
	let best: T | undefined, area = Infinity;
	for (const c of candidates) {
		if (c.width <= 0 || c.height <= 0) continue;
		if (x < c.left - slop || x > c.left + c.width + slop || y < c.top - slop || y > c.top + c.height + slop) continue;
		const a = c.width * c.height;
		if (a < area) {
			best = c;
			area = a;
		}
	}
	return best;
}

/**
 * The page block a shown paragraph comes from: the same id, or, for a block the
 * overlay split into paragraphs (`<id>::pN`), the block itself — as the plugin's
 * reader session looks it up.
 */
export function ownerBlock<T extends { id: string }>(blocks: readonly T[], id: string): T | undefined {
	return blocks.find(b => b.id === id) ?? blocks.find(b => b.id === id.replace(/::p\d+$/, ''));
}

export interface TapMessage {
	type: 'block';
	page: number;
	id: string;
	blockType: string;
	kind: TapKind;
	source: string;
	translation: string;
	reason?: string;
	/** Where the paragraph is printed (PDF user space, [x1, y1, x2, y2]), one area per column it runs through: the
	 * open book marks them on the printed leaf. */
	pdfRects?: PdfArea[];
	/** The figures and tables on other pages that it speaks of (figureIndex.ts keys). */
	figures?: string[];
	/** Where it stands in the view now, x, y, width, height: on iPad its card points at it. */
	rect?: [number, number, number, number];
}

export type PdfArea = [number, number, number, number];

/** Lines in reading order as areas: one under the other in one column belong together; the next column is a new area. */
export function pdfAreas(lines: readonly (readonly number[])[]): PdfArea[] {
	const out: PdfArea[] = [];
	for (const l of lines) {
		const r: PdfArea = [Math.min(l[0]!, l[2]!), Math.min(l[1]!, l[3]!), Math.max(l[0]!, l[2]!), Math.max(l[1]!, l[3]!)];
		if (!r.every(Number.isFinite) || r[2] - r[0] <= 0 || r[3] - r[1] <= 0) continue;
		const last = out[out.length - 1], h = r[3] - r[1];
		if (last && r[0] < last[2] && r[2] > last[0] && r[1] < last[3] && last[1] - r[3] < h * 2.5) {
			out[out.length - 1] = [Math.min(last[0], r[0]), Math.min(last[1], r[1]), Math.max(last[2], r[2]), Math.max(last[3], r[3])];
		}
		else out.push(r);
	}
	return out;
}

/** What the app shows for a tapped paragraph. */
export function tapMessage(
	input: { page: number; id: string; blockType: string; source: string; shown: string; unfit: boolean; mark?: { kind: string | null; reason: string | null } }
): TapMessage {
	const translation = input.shown.trim();
	const kind: TapKind = input.mark?.kind === 'failed'
		? 'failed'
		: input.unfit || input.mark?.kind === 'unfit'
		? 'unfit'
		: translation
		? 'translated'
		: 'original';
	const message: TapMessage = {
		type: 'block',
		page: input.page,
		id: input.id,
		blockType: input.blockType,
		kind,
		source: input.source.trim(),
		translation: kind === 'failed' ? '' : translation
	};
	if (kind === 'unfit' && input.mark?.reason) message.reason = input.mark.reason;
	return message;
}

type Peek = (ids: string[], on: boolean) => void;

/** M5b: the gestures besides a tap. */
export interface TapOptions {
	/** A second tap within this many ms is a double tap (0: no double taps; a tap acts at once). */
	doubleTapMs?: number;
	/** M5b: a double tap on a paragraph — its box in document coordinates (the app zooms to its column). */
	onDoubleTap?: (box: { x: number; y: number; width: number; height: number }) => void;
	/** M5b: a hold began to show the original (the app gives a light tap of feedback). */
	onHold?: () => void;
	/** M5b: before the sheet opens, the paragraph moves to the upper part of the view (the sheet covers the lower one). */
	scrollIntoUpperHalf?: (node: HTMLElement) => Promise<void>;
	/** M5b: two fingers held still show every page's original until they lift. */
	showOriginal?: (on: boolean) => void;
	/** Books-B: a tap beside the translated paragraphs — a margin, a figure, a page not translated yet (the app shows or hides its bars). */
	onEmptyTap?: () => void;
	/** The open book: the printed leaf marks the original, so a tap leaves the translation where it is. */
	beside?: () => boolean;
	/** Where a paragraph is printed (TapMessage.pdfRects). */
	areas?: (pageIndex: number, id: string, node: HTMLElement) => PdfArea[];
	/** Hold this long (ms), moving less than 8 px, to see the original in place. */
	holdMs?: number;
}

interface Hit {
	page: HTMLElement;
	pageIndex: number;
	node: HTMLElement;
	id: string;
	/** Nothing lies over it, `node` is its mark: the service returned nothing for it, or it stays as printed (on a picture, in a table). */
	bare?: boolean;
}

/** The paragraphs nothing lies over, from their marks (a strip left of each, `data-pm-width` wide paragraphs). */
function bareParagraphs(page: HTMLElement) {
	const laid = new Set([...page.querySelectorAll('[data-pm-block]')].map(n => n.getAttribute('data-pm-block')));
	return [...page.querySelectorAll<HTMLElement>('.pm-kept-mark')].filter(m => !laid.has(m.getAttribute('data-pm-mark-for'))).map(node => {
		const r = node.getBoundingClientRect(), drawn = parseFloat(node.style.height) || r.height;
		const width = Number(node.getAttribute('data-pm-width')) * (drawn > 0 ? r.height / drawn : 1);
		return { id: node.getAttribute('data-pm-mark-for') ?? '', left: r.left, top: r.top, width: r.width + width, height: r.height, node };
	});
}

/** The paragraph under a point of a translated page, if any. */
function hitAt(target: EventTarget | null, x: number, y: number): Hit | undefined {
	const page = (target as Element | null)?.closest?.('.pm-repage') as HTMLElement | null;
	if (!page) return undefined;
	const nodes = [...page.querySelectorAll<HTMLElement>('[data-pm-block]')];
	const candidates = nodes.map(node => {
		const r = node.getBoundingClientRect();
		return { id: node.getAttribute('data-pm-block') ?? '', left: r.left, top: r.top, width: r.width, height: r.height, node };
	});
	const hit = pickBlock(candidates, x, y);
	const pageIndex = Number(page.getAttribute('data-pm-page'));
	if (hit) return { page, pageIndex, node: hit.node, id: hit.id };
	const missing = pickBlock(bareParagraphs(page), x, y);
	return missing ? { page, pageIndex, node: missing.node, id: missing.id, bare: true } : undefined;
}

const peek = (page: HTMLElement, id: string, on: boolean) => (page as HTMLElement & { pmPeek?: Peek }).pmPeek?.([id], on);

/**
 * Listens for taps on translated pages. `source(page, id)` gives a block's
 * source text; `post` sends the message to the app. Returns `unpeek`, which
 * puts the translation back (the app calls it when the sheet closes).
 *
 * M5b: a hold (180 ms, still) shows the paragraph's original in place until the
 * finger lifts, without a sheet; a double tap zooms to the paragraph's column;
 * two fingers held still show every page's original; a tap first moves the
 * paragraph into the upper half of the view, then opens the sheet.
 */
export function listenForTaps(
	root: HTMLElement,
	source: (pageIndex: number, id: string) => { text: string; type: string; translation?: string; figures?: string[] } | undefined,
	post: (m: TapMessage) => void,
	options: TapOptions = {}
): () => void {
	const doubleTapMs = options.doubleTapMs ?? 0, holdMs = options.holdMs ?? 180;
	let peeked: { page: HTMLElement; id: string } | undefined;
	const unpeek = (): void => {
		if (!peeked) return;
		peek(peeked.page, peeked.id, false);
		peeked = undefined;
	};
	const open = async (hit: Hit): Promise<void> => {
		const block = source(hit.pageIndex, hit.id);
		if (!block) return;
		const mark = hit.page.querySelector<HTMLElement>(`[data-pm-mark-for="${typeof CSS !== 'undefined' ? CSS.escape(hit.id) : hit.id}"]`);
		const message = tapMessage({
			page: hit.pageIndex + 1,
			id: hit.id,
			blockType: block.type,
			source: block.text,
			shown: hit.bare ? block.translation ?? '' : hit.node.textContent ?? '',
			unfit: !hit.bare && hit.node.hasAttribute('data-pm-unfit'),
			mark: mark ? { kind: mark.getAttribute('data-pm-kept'), reason: mark.getAttribute('data-pm-reason') } : undefined
		});
		const areas = options.areas?.(hit.pageIndex, hit.id, hit.node) ?? [];
		if (areas.length) message.pdfRects = areas;
		if (block.figures?.length) message.figures = block.figures;
		unpeek();
		await options.scrollIntoUpperHalf?.(hit.node);
		const r = hit.node.getBoundingClientRect(), v = globalThis.visualViewport, k = v?.scale ?? 1;
		message.rect = [(r.left - (v?.offsetLeft ?? 0)) * k, (r.top - (v?.offsetTop ?? 0)) * k, r.width * k, r.height * k];
		if (message.kind === 'translated' && !options.beside?.()) {
			peek(hit.page, hit.id, true);
			peeked = { page: hit.page, id: hit.id };
		}
		post(message);
	};

	// Hold to see the original (M5b).
	let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number; hit: Hit; on: boolean } | undefined;
	let swallowClick = false;
	const endHold = (): void => {
		if (!hold) return;
		clearTimeout(hold.timer);
		if (hold.on) {
			peek(hold.hit.page, hold.hit.id, false);
			swallowClick = true;
		}
		hold = undefined;
	};
	root.addEventListener('pointerdown', (event: PointerEvent) => {
		if (event.isPrimary === false) return endHold();
		const hit = hitAt(event.target, event.clientX, event.clientY);
		if (!hit || hit.bare || hit.node.hasAttribute('data-pm-unfit')) return;
		const h = {
			x: event.clientX,
			y: event.clientY,
			hit,
			on: false,
			timer: setTimeout(() => {
				h.on = true;
				unpeek();
				peek(hit.page, hit.id, true);
				options.onHold?.();
			}, holdMs)
		};
		hold = h;
	});
	root.addEventListener('pointermove', (event: PointerEvent) => {
		if (hold && !hold.on && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) >= 8) endHold();
	});
	root.addEventListener('pointerup', endHold);
	root.addEventListener('pointercancel', endHold);

	// Two fingers held still: every page's original (M5b).
	let pair: { timer: ReturnType<typeof setTimeout>; on: boolean; at: [number, number][] } | undefined;
	const endPair = (): void => {
		if (!pair) return;
		clearTimeout(pair.timer);
		if (pair.on) options.showOriginal?.(false);
		pair = undefined;
	};
	root.addEventListener('touchstart', (event: TouchEvent) => {
		if (event.touches.length !== 2 || !options.showOriginal) return endPair();
		endHold();
		const p = {
			on: false,
			at: [...event.touches].map(t => [t.clientX, t.clientY] as [number, number]),
			timer: setTimeout(() => {
				p.on = true;
				options.showOriginal?.(true);
				options.onHold?.();
			}, 250)
		};
		pair = p;
	}, { passive: true });
	root.addEventListener('touchmove', (event: TouchEvent) => {
		if (!pair || pair.on) return;
		const moved = [...event.touches].some((t, i) => pair!.at[i] && Math.hypot(t.clientX - pair!.at[i]![0], t.clientY - pair!.at[i]![1]) >= 10);
		if (moved) endPair(); // a pinch, not a hold
	}, { passive: true });
	root.addEventListener('touchend', endPair);
	root.addEventListener('touchcancel', endPair);

	// Tap and double tap.
	let pending: { timer: ReturnType<typeof setTimeout>; x: number; y: number; hit: Hit } | undefined;
	root.addEventListener('click', (event: MouseEvent) => {
		if (swallowClick) {
			swallowClick = false;
			return;
		}
		const hit = hitAt(event.target, event.clientX, event.clientY);
		if (!hit) {
			// The second tap of a double tap that strayed off its paragraph is not a tap of its own.
			if (!pending) options.onEmptyTap?.();
			return;
		}
		if (pending && doubleTapMs > 0 && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 30) {
			clearTimeout(pending.timer);
			pending = undefined;
			const r = hit.node.getBoundingClientRect();
			options.onDoubleTap?.({ x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height });
			return;
		}
		if (doubleTapMs <= 0) {
			void open(hit);
			return;
		}
		const p = {
			x: event.clientX,
			y: event.clientY,
			hit,
			timer: setTimeout(() => {
				pending = undefined;
				void open(p.hit);
			}, doubleTapMs)
		};
		pending = p;
	});
	return unpeek;
}
