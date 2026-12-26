/**
 * TRACE 6.0 (iOS M5d): "Translate the whole paper" — every page, one after
 * another (the page in view first; several at once with several services), each through the same manager as reading
 * (cache, fitting, keep-original), so nothing is translated twice. Progress
 * goes out page by page (the Live Activity updates once per page, never per
 * request).
 */
export interface WholeProgress {
	done: number;
	total: number;
	failed: number;
	/** The page being translated (1-based), 0 when finished or stopped. */
	page: number;
	running: boolean;
}

type Settled = 'done' | 'error';

export class WholePaper {
	private readonly settled = new Map<number, Settled>();
	private readonly waiting = new Map<number, (s: Settled) => void>();
	private stopped = false;
	private active = false;

	constructor(
		private readonly total: number,
		private readonly ensure: (pageIndex: number) => Promise<unknown>,
		private readonly report: (p: WholeProgress) => void,
		private readonly pageTimeoutMs = 180_000,
		private readonly atOnce = 1
	) {}

	get running(): boolean {
		return this.active;
	}

	/** A page finished (from the manager's onPage): done, or failed. */
	note(pageIndex: number, status: string): void {
		if (status !== 'done' && status !== 'error') return;
		const s: Settled = status === 'done' ? 'done' : 'error';
		this.settled.set(pageIndex, s);
		this.waiting.get(pageIndex)?.(s);
		this.waiting.delete(pageIndex);
	}

	private progress(page: number): WholeProgress {
		let done = 0, failed = 0;
		for (const s of this.settled.values()) s === 'done' ? done++ : failed++;
		return { done, total: this.total, failed, page, running: this.active };
	}

	/** Every page, starting at `from` (0-based) and wrapping round; pages already done are counted, not asked again. */
	async run(from = 0): Promise<WholeProgress> {
		if (this.active) return this.progress(0);
		this.active = true;
		this.stopped = false;
		const order = [...Array(this.total).keys()].map(i => (i + from) % this.total);
		this.report(this.progress(order[0]! + 1));
		let next = 0;
		const worker = async (): Promise<void> => {
			while (!this.stopped && next < order.length) {
				const pageIndex = order[next++]!;
				if (this.settled.get(pageIndex) === 'done') continue;
				await this.one(pageIndex);
			}
		};
		await Promise.all(Array.from({ length: Math.max(1, Math.min(this.atOnce, this.total)) }, worker));
		this.active = false;
		const last = this.progress(0);
		this.report(last);
		return last;
	}

	private async one(pageIndex: number): Promise<void> {
		this.settled.delete(pageIndex);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const settled = new Promise<Settled>(resolve => {
			this.waiting.set(pageIndex, resolve);
			timer = setTimeout(() => resolve('error'), this.pageTimeoutMs);
		});
		this.report(this.progress(pageIndex + 1));
		await this.ensure(pageIndex).catch(() => undefined);
		const s = await settled;
		clearTimeout(timer);
		if (!this.settled.has(pageIndex)) this.settled.set(pageIndex, s);
		this.waiting.delete(pageIndex);
	}

	stop(): void {
		this.stopped = true;
	}
}
