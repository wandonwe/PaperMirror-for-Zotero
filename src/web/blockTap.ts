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

/**
 * Listens for taps on translated pages. `source(page, id)` gives a block's
 * source text; `post` sends the message to the app. Returns `unpeek`, which
 * puts the translation back (the app calls it when the sheet closes).
 */
export function listenForTaps(
	root: HTMLElement,
	source: (pageIndex: number, id: string) => { text: string; type: string } | undefined,
	post: (m: TapMessage) => void
): () => void {
	let peeked: { page: HTMLElement; id: string } | undefined;
	const unpeek = (): void => {
		if (!peeked) return;
		(peeked.page as HTMLElement & { pmPeek?: Peek }).pmPeek?.([peeked.id], false);
		peeked = undefined;
	};
	root.addEventListener('click', event => {
		const page = (event.target as Element | null)?.closest?.('.pm-repage') as HTMLElement | null;
		if (!page) return;
		const pageIndex = Number(page.getAttribute('data-pm-page'));
		const nodes = [...page.querySelectorAll<HTMLElement>('[data-pm-block]')];
		const candidates = nodes.map(node => {
			const r = node.getBoundingClientRect();
			return { id: node.getAttribute('data-pm-block') ?? '', left: r.left, top: r.top, width: r.width, height: r.height, node };
		});
		const hit = pickBlock(candidates, event.clientX, event.clientY);
		if (!hit) return;
		const block = source(pageIndex, hit.id);
		if (!block) return;
		const mark = page.querySelector<HTMLElement>(`[data-pm-mark-for="${typeof CSS !== 'undefined' ? CSS.escape(hit.id) : hit.id}"]`);
		const message = tapMessage({
			page: pageIndex + 1,
			id: hit.id,
			blockType: block.type,
			source: block.text,
			shown: hit.node.textContent ?? '',
			unfit: hit.node.hasAttribute('data-pm-unfit'),
			mark: mark ? { kind: mark.getAttribute('data-pm-kept'), reason: mark.getAttribute('data-pm-reason') } : undefined
		});
		unpeek();
		if (message.kind === 'translated') {
			(page as HTMLElement & { pmPeek?: Peek }).pmPeek?.([hit.id], true);
			peeked = { page, id: hit.id };
		}
		post(message);
	});
	return unpeek;
}
