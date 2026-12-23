/**
 * 5.5 (5.3 item 2, no UI change): a paragraph the service did not return is
 * retried on its own in the background — after 15 s, once more after 60 s —
 * and then left to the user. Before, it stayed in the original until the user
 * refreshed the page or reopened it.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TranslationManager, AUTO_RETRY_DELAYS_MS, type PageTranslationState } from '../../src/translation/translationManager';

interface Retrying {
	scheduleAutoRetry(pageIndex: number, state: PageTranslationState): void;
	dispose(): void;
	pages: Map<number, PageTranslationState>;
}

function setup(keep: [string, string][], translate: (id: string) => boolean) {
	const calls: { id: string; priority?: number; foreground?: boolean }[] = [];
	const state = {
		pageIndex: 4,
		status: 'done',
		blocks: [],
		translations: new Map<string, string>(),
		keepOrigin: new Map(keep)
	} as unknown as PageTranslationState;
	const manager = Object.assign(Object.create(TranslationManager.prototype), {
		disposed: false,
		pages: new Map([[4, state]]),
		autoRetryAttempts: new Map(),
		autoRetryTimers: new Set(),
		extractWaiters: [],
		prefetchTimer: null,
		scheduler: { dispose() {} },
		requestGate: { dispose() {} },
		extractZombies: new Map(),
		retranslateBlock: async (_page: number, id: string, o: { priority?: number; foreground?: boolean }) => {
			calls.push({ id, ...o });
			const ok = translate(id);
			if (ok) {
				state.translations.set(id, `译 ${id}`);
				state.keepOrigin!.delete(id);
			}
			return ok;
		}
	}) as Retrying;
	return { manager, state, calls };
}

const settle = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

test('unreturned paragraphs are retried alone after 15 s, the failures once more after 60 s, then never', async () => {
	mock.timers.enable({ apis: ['setTimeout'] });
	try {
		const { manager, calls } = setup([['a', 'unrecovered'], ['b', 'unrecovered']], id => id === 'a');
		manager.scheduleAutoRetry(4, manager.pages.get(4)!);
		mock.timers.tick(AUTO_RETRY_DELAYS_MS[0] - 1);
		await settle();
		assert.equal(calls.length, 0, 'not before the first delay');
		mock.timers.tick(1);
		await settle();
		assert.deepEqual(calls.map(c => c.id), ['a', 'b'], 'each paragraph on its own');
		assert.ok(calls.every(c => c.foreground === false && c.priority! < 20), 'in the background, below prefetch');
		mock.timers.tick(AUTO_RETRY_DELAYS_MS[1]);
		await settle();
		assert.deepEqual(calls.map(c => c.id), ['a', 'b', 'b'], 'only the one still missing, once more');
		mock.timers.tick(10 * AUTO_RETRY_DELAYS_MS[1]);
		await settle();
		assert.equal(calls.length, 3, 'no third automatic try');
	}
	finally {
		mock.timers.reset();
	}
});

test('skipped-after-two-runs and already-translated paragraphs are not retried', async () => {
	mock.timers.enable({ apis: ['setTimeout'] });
	try {
		const { manager, state, calls } = setup([['old', 'repeated-failure'], ['done', 'unrecovered']], () => true);
		state.translations.set('done', '已译');
		manager.scheduleAutoRetry(4, state);
		mock.timers.tick(AUTO_RETRY_DELAYS_MS[1] * 2);
		await settle();
		assert.deepEqual(calls, []);
	}
	finally {
		mock.timers.reset();
	}
});

test('a refreshed page or a closed reader drops pending retries', async () => {
	mock.timers.enable({ apis: ['setTimeout'] });
	try {
		const first = setup([['a', 'unrecovered']], () => false);
		first.manager.scheduleAutoRetry(4, first.state);
		first.manager.pages.set(4, { ...first.state } as PageTranslationState); // 重新翻译本页 made a new state
		mock.timers.tick(AUTO_RETRY_DELAYS_MS[0]);
		await settle();
		assert.deepEqual(first.calls, [], "the old run's retry does not touch the refreshed page");

		const second = setup([['a', 'unrecovered']], () => false);
		second.manager.scheduleAutoRetry(4, second.state);
		second.manager.dispose();
		mock.timers.tick(AUTO_RETRY_DELAYS_MS[0]);
		await settle();
		assert.deepEqual(second.calls, [], 'closing the reader cancels it');
	}
	finally {
		mock.timers.reset();
	}
});
