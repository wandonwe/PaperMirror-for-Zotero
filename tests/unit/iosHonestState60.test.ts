/**
 * TRACE 6.0 (iOS review 12-26): the reader says what the page waits for. A busy
 * service (429) is asked again after a wait; until now the app went on saying
 * "translating" all the while.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TranslationManager } from '../../src/translation/translationManager';
import { PaperMirrorError } from '../../src/types/models';
import type { SourceBlock } from '../../src/types/models';

test('a busy service: the host is told of the wait before the page is asked for again', async () => {
	const block = {
		id: 'b1',
		type: 'paragraph',
		order: 0,
		pageIndex: 0,
		sourceText: 'The dose was reduced in half of the patients.',
		boundingBox: [0, 0, 100, 20]
	} as unknown as SourceBlock;
	const waits: [number, string][] = [];
	let asked = 0, askedWhenTold = -1;
	const manager = new TranslationManager(
		{
			extractPage: async () => [block],
			readCache: async () => null,
			writeCache: async () => true,
			readSegments: async () => new Map<string, string>(),
			writeSegments: async () => {},
			translateRequest: async (req: { blocks: { id: string }[] }) => {
				asked++;
				if (asked === 1) {
					throw new PaperMirrorError('RATE_LIMITED', 'busy', { httpStatus: 429, retryable: true });
				}
				return {
					translations: req.blocks.map(b => ({ id: b.id, translatedText: '\u4e00\u534a\u60a3\u8005\u7684\u5242\u91cf\u51cf\u5c11\u4e86\u3002' }))
				};
			},
			getLanguages: () => ({ source: 'en', target: 'zh-CN' }),
			getDocumentTitle: () => '',
			getGlossary: () => [],
			useContext: () => false,
			pageCount: () => 1
		} as unknown as ConstructorParameters<typeof TranslationManager>[0],
		{
			onPageUpdate: () => {},
			onRetryWait: (page, code) => {
				waits.push([page, code]);
				askedWhenTold = asked;
			}
		},
		{ prefetch: false, delayFn: async () => {} }
	);
	await manager.ensurePage(0, 0, { foreground: true });
	for (let i = 0; i < 100 && manager.getPageState(0)?.status !== 'done'; i++) await new Promise(r => setTimeout(r, 10));
	assert.equal(manager.getPageState(0)?.error, undefined);
	assert.deepEqual(waits, [[0, 'RATE_LIMITED']]);
	assert.equal(askedWhenTold, 1, 'told before the second request');
	assert.equal(manager.getPageState(0)?.translations.size, 1);
	manager.dispose();
});
