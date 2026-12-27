/**
 * TRACE 6.0 (iOS M3c): fitting a translated page into its original geometry,
 * with the plugin's own steps and order (ReaderSession.resolveStrictUnfit):
 * measure once fonts settle; widen into blank space; shrink the type a little;
 * for what still does not fit, ask the model for a shorter text (at most two
 * rounds, only for providers that honour a character budget); what is left
 * keeps the original. Between blocks it yields to the page, so scrolling
 * stays smooth (the plugin does the same since 5.4).
 */
import {
	applyCompressedStrict,
	expandStrictBlocks,
	planStrictRetry,
	revertStrictBlocks,
	settleStrictPage,
	shrinkStrictBlocks,
	type UnfitBlock
} from '../ui/strictPageReplacement';
import type { TranslationManager } from '../translation/translationManager';
import { getProvider } from '../translation/providers/registry';
import { supportsCharBudget } from '../translation/providers/types';

export const MAX_COMPRESS_ROUNDS = 2;

export interface PlacementStats {
	replaceable: number;
	committed: number;
	abandoned: number;
	/** Paragraphs without any translation, and table cells that found no place: beside `replaceable`, not in it. */
	untranslated: number;
	tableFailed: number;
	/** Paragraphs translated but left as printed (on a watermark, in a table's area): beside `replaceable` too. */
	keptText?: number;
	/** Shorter texts asked for, and blocks they were asked for. */
	compressRequests: number;
	compressedBlocks: number;
}

const yieldNow = (): Promise<void> => new Promise(r => setTimeout(r, 0));

export async function placePage(
	element: HTMLElement,
	pageIndex: number,
	manager: TranslationManager,
	providerId: string,
	live: () => boolean,
	/** M5a: `compress: false` — a page shown before, fitted again from memory: no request for shorter texts. 'stored': only those kept from before. */
	options: { compress?: boolean | 'stored' } = {}
): Promise<PlacementStats | null> {
	const unfit = await new Promise<UnfitBlock[]>(resolve => settleStrictPage(element, (u, final) => final && resolve(u)));
	const rounds = new Map<string, number>();
	const counts = { compressRequests: 0, compressedBlocks: 0 };
	const budgetCapable = options.compress !== false && supportsCharBudget(getProvider(providerId));
	let pending = unfit, unchanged = new Set<string>();
	while (pending.length) {
		if (!live()) return null;
		const afterExpand: UnfitBlock[] = [];
		for (const u of pending) {
			if (unchanged.has(u.id) || expandStrictBlocks(element, [u.id]).length) afterExpand.push(u);
			await yieldNow();
		}
		const stillAfterShrink: string[] = [];
		for (const u of afterExpand) {
			if (unchanged.has(u.id)) stillAfterShrink.push(u.id);
			else stillAfterShrink.push(...shrinkStrictBlocks(element, [u.id]));
			await yieldNow();
		}
		const plan = planStrictRetry(afterExpand, {
			shrink: () => stillAfterShrink,
			roundsFor: id => rounds.get(id) ?? 0,
			maxRounds: MAX_COMPRESS_ROUNDS,
			budgetCapable
		});
		if (plan.revert.length) revertStrictBlocks(element, plan.revert);
		if (!plan.compress.length) break;
		for (const id of plan.compress) rounds.set(id, (rounds.get(id) ?? 0) + 1);
		const entries = afterExpand.filter(u => plan.compress.includes(u.id));
		if (options.compress !== 'stored') {
			counts.compressRequests++;
			counts.compressedBlocks += entries.length;
		}
		const accepted = await manager.compressBlocks(pageIndex, entries, { storedOnly: options.compress === 'stored' }).catch(() => new Map<string, string>());
		if (!live()) return null;
		const stillUnfit = applyCompressedStrict(element, accepted);
		const noProgress = entries.filter(e => !accepted.has(e.id) && !stillUnfit.some(s => s.id === e.id));
		// Back with no new text: nothing to measure again (the plugin's 5.4 rule).
		unchanged = new Set(noProgress.map(e => e.id));
		pending = [...stillUnfit, ...noProgress];
	}
	const stats = (element as unknown as { pmStats?: () => Omit<PlacementStats, 'compressRequests' | 'compressedBlocks'> }).pmStats?.();
	return stats ? { ...stats, ...counts } : null;
}
