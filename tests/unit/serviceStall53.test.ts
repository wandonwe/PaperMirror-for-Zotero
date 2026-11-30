/**
 * 5.3: a hung or slow translation service is visible and named.
 *
 * Before: nothing changed in the capsule until the idle watchdog gave up after
 * 150 s, and the failure line was the raw English transport message ("The
 * request timed out after 60000 ms.") even in a Chinese interface.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TranslationManager, STALL_NOTICE_MS, type PageTranslationState } from '../../src/translation/translationManager';
import { userFailureMessage } from '../../src/translation/failureMessage';
import { capsuleStateFor } from '../../src/ui/statusCapsule';
import { PaperMirrorError } from '../../src/types/models';
import { getString } from '../../src/utils/l10n';

interface Watchdog {
	translateWithIdleWatchdog(
		pageIndex: number,
		state: PageTranslationState,
		signal: AbortSignal,
		bypass: unknown,
		blocks: unknown[],
		extractedAt: number
	): Promise<void>;
}

test('a page with no completed request for a while is marked stalled, and un-marked on the next completion', async () => {
	mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
	try {
		const notified: boolean[] = [];
		let beat: (() => void) | undefined;
		let finish: (() => void) | undefined;
		const manager = Object.assign(Object.create(TranslationManager.prototype), {
			pageTiming: new Map(),
			notify: (s: PageTranslationState) => notified.push(!!s.stalled),
			translatePage: (_s: unknown, _sig: unknown, _b: unknown, heartbeat: () => void) => {
				beat = heartbeat;
				return new Promise<void>((resolve) => {
					finish = resolve;
				});
			}
		}) as Watchdog;
		const state = { pageIndex: 2, status: 'translating', blocks: [], translations: new Map() } as unknown as PageTranslationState;
		const run = manager.translateWithIdleWatchdog(2, state, new AbortController().signal, {}, [], Date.now());

		mock.timers.tick(STALL_NOTICE_MS - 5000);
		assert.equal(state.stalled, undefined, 'not yet');
		mock.timers.tick(10_000);
		assert.equal(state.stalled, true, 'marked after STALL_NOTICE_MS without progress');
		assert.deepEqual(notified, [true], 'the view is told once');
		mock.timers.tick(20_000);
		assert.deepEqual(notified, [true], 'no repeat notifications while still stalled');

		beat!();
		assert.equal(state.stalled, false, 'a completed request clears it');
		assert.deepEqual(notified, [true, false]);

		finish!();
		await run;
		assert.equal(state.stalled, false);
	}
	finally {
		mock.timers.reset();
	}
});

test('the capsule says which service is slow while still translating', () => {
	const base = { phase: 'translating' as const, currentPage: 3, totalPages: 10, segTotal: 12, segTranslated: 4, segPlaced: 0, kept: 0 };
	assert.doesNotMatch(capsuleStateFor(base).sub ?? '', /DeepSeek/);
	const slow = capsuleStateFor({ ...base, stalled: true, provider: 'DeepSeek' });
	assert.ok(slow.sub?.includes(getString('papermirror-capsule-slow', { provider: 'DeepSeek' })), slow.sub);
	assert.ok(slow.sub?.startsWith(getString('papermirror-capsule-counts', { translated: 4, placed: 0, total: 12 })), 'the counts stay');
	assert.equal(slow.action?.kind, 'cancel', 'stop stays available');
});

test('failures from the service are localized and name it; localized messages are kept', () => {
	const timeout = new PaperMirrorError('TIMEOUT', 'The request timed out after 60000 ms.', { retryable: true });
	assert.equal(userFailureMessage(timeout, 'DeepSeek'), getString('papermirror-error-unresponsive', { provider: 'DeepSeek' }));
	assert.match(userFailureMessage(timeout, 'DeepSeek')!, /DeepSeek/);
	const network = new PaperMirrorError('NETWORK', 'Network error: the request did not complete.', { retryable: true });
	assert.equal(userFailureMessage(network, 'Qwen'), getString('papermirror-error-unreachable', { provider: 'Qwen' }));
	assert.equal(
		userFailureMessage(new PaperMirrorError('INVALID_API_KEY', 'Authentication failed (HTTP 401).'), 'x'),
		getString('papermirror-error-invalid-api-key')
	);
	assert.equal(
		userFailureMessage(new PaperMirrorError('QUOTA_EXCEEDED', 'insufficient quota (HTTP 429).'), 'x'),
		getString('papermirror-error-quota-exceeded')
	);
	// Already-localized errors keep their own, more specific message.
	assert.equal(userFailureMessage(new PaperMirrorError('EXTRACTION_FAILED', 'localized text'), 'x'), undefined);
	assert.equal(userFailureMessage(new PaperMirrorError('UNKNOWN', 'temperature message'), 'x'), undefined);
	assert.equal(userFailureMessage(undefined, 'x'), undefined);
});
