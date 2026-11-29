import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cache from '../../src/cache/cacheManager';
import { confirmDestructive } from '../../src/utils/confirmDestructive';
import { TranslationManager, type TranslationDeps } from '../../src/translation/translationManager';
import type { SourceBlock } from '../../src/types/models';

const deferred = <T>() => {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>(r => {
		resolve = r;
	});
	return { promise, resolve };
};

function installFs(hooks: { beforeMkdir?: () => Promise<void> } = {}): Map<string, { text: string; mtime: number }> {
	const files = new Map<string, { text: string; mtime: number }>();
	let clock = 1;
	const g = globalThis as any;
	g.Zotero = { DataDirectory: { dir: '/data' } };
	g.PathUtils = {
		join: (...p: string[]) => p.join('/'),
		parent: (p: string) => p.slice(0, p.lastIndexOf('/')),
		filename: (p: string) => p.slice(p.lastIndexOf('/') + 1)
	};
	g.IOUtils = {
		exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(p + '/')),
		readJSON: async (p: string) => {
			const f = files.get(p);
			if (!f) throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
			return JSON.parse(f.text);
		},
		writeJSON: async (p: string, v: unknown) => {
			files.set(p, { text: JSON.stringify(v), mtime: clock++ });
		},
		makeDirectory: async () => {
			await hooks.beforeMkdir?.();
		},
		setPermissions: async () => {},
		stat: async (p: string) => {
			const f = files.get(p);
			if (!f) throw new Error('NotFound');
			return { size: f.text.length, lastModified: f.mtime, type: 'regular' };
		},
		remove: async (p: string) => {
			for (const k of [...files.keys()]) if (k === p || k.startsWith(p + '/')) files.delete(k);
		},
		getChildren: async (
			p: string
		) => [...new Set([...files.keys()].filter(k => k.startsWith(p + '/')).map(k => p + '/' + k.slice(p.length + 1).split('/')[0]))]
	};
	return files;
}
const ctx = {
	attachmentKey: 'ATTKEY',
	fileHash: 'fh',
	provider: 'openai',
	model: 'm',
	promptVersion: 4,
	customPromptHash: 'c',
	glossaryHash: 'g',
	noTranslateHash: 'n',
	settingsHash: 's'
};

test('clearAll during an in-flight segment flush does not write the old store back (5.2, 审核 D-05)', async () => {
	let gate: ReturnType<typeof deferred<void>> | null = null;
	const started = deferred<void>();
	const files = installFs({
		beforeMkdir: async () => {
			if (gate) {
				started.resolve();
				await gate.promise;
			}
		}
	});
	cache.setSegmentFlushDelayMs(0);
	try {
		await cache.writeSegments(ctx as never, [{ hash: 'old1', translatedText: '旧1' }, { hash: 'old2', translatedText: '旧2' }]);
		gate = deferred<void>();
		const w = cache.writeSegments(ctx as never, [{ hash: 'new', translatedText: '新' }]);
		await started.promise; // the flush holds its merge base and is about to write
		const cleared = cache.clearAll();
		gate.resolve();
		await w;
		await cleared;
		assert.deepEqual([...files.keys()].filter(k => k.includes('shared-segments')), [], 'nothing survives the clear');
		// The store works again afterwards.
		gate = null;
		await cache.writeSegments(ctx as never, [{ hash: 'after', translatedText: '后' }]);
		assert.equal((await cache.readSegments(ctx as never, ['after', 'old1'])).get('after'), '后');
		assert.equal((await cache.readSegments(ctx as never, ['old1'])).has('old1'), false);
	}
	finally {
		delete (globalThis as any).IOUtils;
		delete (globalThis as any).PathUtils;
		delete (globalThis as any).Zotero;
	}
});

test('confirmDestructive: no prompt that can be shown means no (5.2, 审核 G1)', () => {
	const g = globalThis as any;
	assert.equal(confirmDestructive(null, 't', 'b'), false, 'nothing to ask with');
	assert.equal(confirmDestructive({ confirm: () => true }, 't', 'b'), true);
	assert.equal(
		confirmDestructive(
			{
				confirm: () => {
					throw new Error('x');
				}
			},
			't',
			'b'
		),
		false
	);
	g.Services = { prompt: { confirm: () => false } };
	try {
		assert.equal(confirmDestructive({ confirm: () => true }, 't', 'b'), false, 'the prompt service answers');
	}
	finally {
		delete g.Services;
	}
});

test('after requireFreshSegments every page re-requests instead of reusing the shared store (5.2, 审核 D-02)', async () => {
	const blocks: SourceBlock[] = [{ id: 'b', pageIndex: 0, order: 0, type: 'paragraph', sourceText: 'A paragraph that was translated before.' }];
	let requests = 0;
	const deps: TranslationDeps = {
		extractPage: async () => blocks,
		readCache: async () => null,
		writeCache: async () => true,
		readSegments: async (_p, hashes) => new Map(hashes.map(h => [h, '旧的段落译文。'])),
		writeSegments: async () => {},
		translateRequest: async req => {
			requests++;
			return { translations: req.blocks.map(b => ({ id: b.id, translatedText: '新的段落译文。' })) };
		},
		getLanguages: () => ({ source: 'en', target: 'zh-CN' }),
		getDocumentTitle: () => '',
		getGlossary: () => [],
		useContext: () => false,
		pageCount: () => 1
	};
	const m = new TranslationManager(deps, { onPageUpdate: () => {} }, { prefetch: false, delayFn: async () => {} });
	try {
		await m.ensurePage(0, 10);
		assert.equal(requests, 0, 'a normal open reuses the segment store');
		assert.equal(m.getPageState(0)!.translations.get('b'), '旧的段落译文。');
		await m.resetAllAndWait();
		m.requireFreshSegments();
		await m.ensurePage(0, 10);
		assert.equal(requests, 1);
		assert.equal(m.getPageState(0)!.translations.get('b'), '新的段落译文。');
	}
	finally {
		m.dispose();
	}
});
