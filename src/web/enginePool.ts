/**
 * iOS polish: several translation services at once, as the plugin does it
 * (ReaderSession + providerPool.ts): each page belongs to one service, the page
 * in view goes to the fastest one measured, a slow service works ahead. Only
 * language models with a saved key join (a local server needs none). With one
 * service everything here answers with it, and nothing differs from before.
 * Unlike the plugin, a slow request is not sent to a second service as well: a
 * page is paid for once.
 */
import {
	buildPool,
	pickProviderForPage,
	poolLanePlan,
	prefetchWindowFor,
	type ProviderThroughput,
	rankProvidersForPage,
	routeProviderForPage
} from '../translation/providerPool';
import { getProvider } from '../translation/providers/registry';

type Throughput = Record<string, ProviderThroughput>;

/** What the pool needs from the TranslationManager. */
export interface PoolManager {
	providerThroughput(): Throughput;
	currentPageIndex(): number;
	setLaneCaps(caps: Record<string, { min: number; initial: number; max: number }>): void;
	setGlobalConcurrency(n: number): void;
	setPrefetchWindow(forward: number, backward: number): void;
}

/** Pages in flight at most, over all services: a phone draws and lays them out too. */
const GLOBAL_MAX = 6;

export function parseEngines(value: unknown): string[] {
	try {
		const raw: unknown = JSON.parse(String(value ?? '[]'));
		return Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && x !== ''))] : [];
	}
	catch {
		return [];
	}
}

export class EnginePool {
	private pool: string[];
	private readonly offsets = new Map<number, number>();
	private manager: PoolManager | null = null;

	private constructor(private readonly primary: string, pool: string[], private readonly known: string[]) {
		this.pool = pool;
	}

	/** One service. */
	static single(primary: string): EnginePool {
		return new EnginePool(primary, [primary], [primary]);
	}

	/** `extras` as chosen in the settings; those without a key are left out. `on: false` keeps the choice but uses one. */
	static async load(primary: string, extras: readonly string[], on: boolean, hasKey: (id: string) => Promise<boolean>): Promise<EnginePool> {
		const usable: string[] = [];
		for (const id of on ? extras : []) {
			// getProvider answers an id it does not know with the free engine: not here.
			const provider = getProvider(id);
			if (provider.id === id && (!provider.requiresApiKey || await hasKey(id))) usable.push(id);
		}
		return new EnginePool(primary, buildPool(primary, usable), [...new Set([primary, ...extras])]);
	}

	get members(): readonly string[] {
		return this.pool;
	}

	/** Lanes, ceiling and look-ahead as the plugin sets them; one service keeps the manager's own. */
	attach(manager: PoolManager): void {
		this.manager = manager;
		if (this.pool.length < 2) return;
		const plan = poolLanePlan(this.pool.map(id => ({ id, requiresApiKey: getProvider(id).requiresApiKey, local: id === 'ollama' })), 'stable');
		manager.setLaneCaps(plan.laneBands);
		manager.setGlobalConcurrency(Math.min(GLOBAL_MAX, plan.initialSum));
		const ahead = prefetchWindowFor('auto', this.pool.length);
		manager.setPrefetchWindow(ahead.forward, ahead.backward);
	}

	/** The service that translates a page now. */
	forPage(pageIndex: number): string {
		if (this.pool.length < 2) return this.primary;
		const offset = this.offsets.get(pageIndex) ?? 0;
		if (offset) {
			const rank = rankProvidersForPage(this.pool, pageIndex);
			return rank[offset % rank.length]!;
		}
		return routeProviderForPage(this.pool, pageIndex, this.manager?.currentPageIndex() ?? pageIndex, this.manager?.providerThroughput() ?? {});
	}

	/** The service a page's cache entry is kept under: by the settings only, whichever translated it. */
	canonical(pageIndex: number): string {
		return this.pool.length < 2 ? this.primary : pickProviderForPage(this.pool, pageIndex);
	}

	/** Where else a page may have been kept: before a service was added, removed or switched off. */
	alsoCachedUnder(pageIndex: number): string[] {
		const own = this.canonical(pageIndex);
		return [...new Set([...this.known, ...this.pool])].filter(id => id !== own);
	}

	/** The page's service keeps failing it: the rest of the page goes to the next one. */
	rotate(pageIndex: number): void {
		if (this.pool.length > 1) this.offsets.set(pageIndex, ((this.offsets.get(pageIndex) ?? 0) + 1) % this.pool.length);
	}

	/** Pages of "the whole paper" under way together. */
	get pagesAtOnce(): number {
		return this.pool.length < 2 ? 1 : Math.min(GLOBAL_MAX, this.pool.length * 2);
	}
}
