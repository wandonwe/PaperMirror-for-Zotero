/**
 * 5.4: run per-block work in slices so no single main-thread task blocks the
 * reader for long. Items are processed in order, one at a time, exactly as one
 * long loop would; between slices the event loop gets a turn (scrolling,
 * painting, input). On device the expand / shrink / probe passes ran 100–800 ms
 * each as one task; sliced, each task stays near the budget.
 */

/** Work per slice before yielding (ms). */
export const SLICE_BUDGET_MS = 40;

export interface SliceOptions {
	/** Give the event loop a turn (e.g. a 0 ms timeout in the page's window). */
	yieldNow: () => Promise<void>;
	/** False once the work is stale (a newer render, a closed page). */
	live: () => boolean;
	now?: () => number;
	budgetMs?: number;
}

/** Runs `run` for every item in order. Resolves false if it stopped because `live()` turned false. */
export async function sliceEach<T>(items: readonly T[], run: (item: T) => void, opts: SliceOptions): Promise<boolean> {
	const now = opts.now ?? (() => Date.now());
	const budget = opts.budgetMs ?? SLICE_BUDGET_MS;
	let started = now();
	for (const item of items) {
		if (!opts.live()) return false;
		run(item);
		if (now() - started >= budget) {
			await opts.yieldNow();
			started = now();
		}
	}
	return opts.live();
}

/** A 0 ms timeout in the given window (falls back to the global one). */
export function yieldToWindow(win: { setTimeout?: (fn: () => void, ms: number) => unknown } | null | undefined): Promise<void> {
	return new Promise(resolve => {
		if (win?.setTimeout) win.setTimeout(resolve, 0);
		else setTimeout(resolve, 0);
	});
}
