/**
 * 导出流程的行为测试 (5.2, 审核 AH-3)。保存对话框本身 6.0 起在 Zotero 平台层
 * (src/platform/zotero.ts),会话经 platform().ui.savePicker 调用它。
 *
 * 取代 exportFileSink.test.ts 里两条读 readerSession.ts 源码的结构闸:
 * 「保存对话框三级尝试的顺序」与「导出流程的四条规矩」。这里直接调用
 * ReaderSession 的私有方法,平台对象(ChromeUtils / Components / Services /
 * Zotero)用最小桩替代;不写任何文件。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReaderSession } from '../../src/reader/readerSession';
import { ExportStageError } from '../../src/export/diagnosticsJsonl';
import { getString } from '../../src/utils/l10n';
import { zoteroPlatform } from '../../src/platform/zotero';

type G = Record<string, unknown>;
const g = globalThis as G;

interface ExportSession {
	createSavePicker(fileName: string, title: string, win: unknown): { show(): Promise<'ok' | 'cancel'>; path(): string | null } | null;
	resolveSavePath(fileName: string, kind: 'corpus' | 'diagnostics'): Promise<string | null>;
	runExport(kind: 'corpus' | 'diagnostics'): Promise<void>;
}

function session(extra: Record<string, unknown> = {}): ExportSession & { notices: string[] } {
	const notices: string[] = [];
	return Object.assign(Object.create(ReaderSession.prototype), {
		notices,
		flashNotice: (m: string) => {
			notices.push(m);
		},
		...extra
	});
}

/** 安装平台桩,返回还原函数。 */
function platform(stubs: G): () => void {
	const saved = new Map<string, unknown>();
	for (const [k, v] of Object.entries(stubs)) {
		saved.set(k, g[k]);
		g[k] = v;
	}
	return () => {
		for (const [k, v] of saved) if (v === undefined) delete g[k]; else g[k] = v;
	};
}

class RawPicker {
	static parents: unknown[] = [];
	static accepts: (parent: unknown) => boolean = () => true;
	static result = 0;
	file: unknown = { path: '/picked/raw.jsonl' };
	defaultString = '';
	init(parent: unknown): void {
		RawPicker.parents.push(parent);
		if (!RawPicker.accepts(parent)) throw new Error('bad parent');
	}
	appendFilter(): void {}
	open(cb: (r: number) => void): void {
		cb(RawPicker.result);
	}
}
const rawComponents = (made: { n: number }) => ({
	classes: {
		'@mozilla.org/filepicker;1': {
			createInstance: () => {
				made.n++;
				return new RawPicker();
			}
		}
	},
	interfaces: { nsIFilePicker: {} }
});

test('保存对话框: Zotero 的 FilePicker 包装优先,拿到就用,不碰裸 nsIFilePicker (2.8.8 真机修正)', async () => {
	const made = { n: 0 };
	class ZoteroPicker {
		file: unknown = '/picked/zotero.jsonl';
		defaultString = '';
		init(): void {}
		appendFilter(): void {}
		async show(): Promise<number> {
			return 0;
		}
	}
	const restore = platform({
		ChromeUtils: {
			importESModule: (url: string) => {
				assert.match(url, /filePicker\.mjs$/);
				return { FilePicker: ZoteroPicker };
			}
		},
		Components: rawComponents(made)
	});
	try {
		const picker = zoteroPlatform().ui.savePicker('x.jsonl', 't', {});
		assert.ok(picker);
		assert.equal(await picker.show(), 'ok');
		assert.equal(picker.path(), '/picked/zotero.jsonl', '包装给的就是路径字符串');
		assert.equal(made.n, 0, '包装可用时不构造裸 nsIFilePicker');
	}
	finally {
		restore();
	}
});

test('保存对话框: 包装不可用时,裸 nsIFilePicker 先试 BrowsingContext 再试 window;都不成返回 null (2.8.8)', async () => {
	const made = { n: 0 };
	const restore = platform({
		ChromeUtils: {
			importESModule: () => {
				throw new Error('no module');
			}
		},
		Components: rawComponents(made)
	});
	const bc = { kind: 'browsingContext' }, win = { browsingContext: bc };
	try {
		RawPicker.parents = [];
		RawPicker.accepts = p => p === bc;
		const picker = zoteroPlatform().ui.savePicker('x.jsonl', 't', win);
		assert.ok(picker);
		assert.deepEqual(RawPicker.parents, [bc], 'Firefox 111+ 要 BrowsingContext —— 先试它');
		assert.equal(picker.path(), '/picked/raw.jsonl', 'nsIFile 形态也认');
		// 判"成功"而不是判"取消": returnCancel 读不到时取消也必须是 cancel (2.8.9)。
		RawPicker.result = 1;
		assert.equal(await picker.show(), 'cancel');
		RawPicker.result = 2;
		assert.equal(await picker.show(), 'ok', 'returnReplace 也是选好了');
		RawPicker.result = 0;

		RawPicker.parents = [];
		RawPicker.accepts = p => p === win;
		assert.ok(zoteroPlatform().ui.savePicker('x.jsonl', 't', win));
		assert.deepEqual(RawPicker.parents, [bc, win], 'BrowsingContext 被拒再退到 window');

		RawPicker.accepts = () => false;
		assert.equal(zoteroPlatform().ui.savePicker('x.jsonl', 't', win), null, '三条都不成如实返回 null');
	}
	finally {
		restore();
		RawPicker.accepts = () => true;
	}
});

test('选保存位置: 取消即结束;对话框开过却没给路径不再追问备用目录 (2.8.8 / 2.8.9 真机)', async () => {
	let confirms = 0;
	const restore = platform({
		Zotero: { getMainWindow: () => null, DataDirectory: { dir: '/data' } },
		Services: {
			prompt: {
				confirm: () => {
					confirms++;
					return true;
				}
			}
		}
	});
	try {
		const cancel = session({ createSavePicker: () => ({ show: async () => 'cancel', path: () => null }) });
		assert.equal(await cancel.resolveSavePath('x.jsonl', 'corpus'), null);
		assert.deepEqual(cancel.notices, [getString('papermirror-notice-cancelled')]);
		const noPath = session({ createSavePicker: () => ({ show: async () => 'ok', path: () => null }) });
		assert.equal(await noPath.resolveSavePath('x.jsonl', 'corpus'), null);
		assert.deepEqual(noPath.notices, [getString('papermirror-notice-no-save-location')]);
		assert.equal(confirms, 0, '对话框开出来过,就绝不再问"无法打开保存对话框"');
	}
	finally {
		restore();
	}
});

test('选保存位置: 对话框拉不起来时先问,不同意就不写;没有备用目录直接结束 (2.8.8 P3)', async () => {
	const asked: string[] = [];
	let answer = false;
	const restore = platform({
		Zotero: { getMainWindow: () => null, DataDirectory: { dir: '/data' } },
		Services: {
			prompt: {
				confirm: (_w: unknown, _t: string, text: string) => {
					asked.push(text);
					return answer;
				}
			}
		}
	});
	try {
		const s = session({ createSavePicker: () => null });
		assert.equal(await s.resolveSavePath('x.jsonl', 'corpus'), null);
		assert.equal(asked.length, 1);
		assert.equal(asked[0], getString('papermirror-confirm-no-save-dialog', { dir: '/data' }));
		assert.deepEqual(s.notices, [getString('papermirror-notice-cancelled')], '不同意就不写 —— 含全文的语料不能默默落到别处');
		(g.Zotero as G).DataDirectory = undefined;
		const none = session({ createSavePicker: () => null });
		assert.equal(await none.resolveSavePath('x.jsonl', 'corpus'), null);
		assert.equal(asked.length, 1, '没有备用目录就不问');
		assert.equal(none.notices[0], getString('papermirror-notice-no-save-dialog'));
	}
	finally {
		restore();
	}
});

test('导出: 语料先过隐私确认,不同意就不准备数据;漏出的异常变成一句带阶段的提示 (2.8.8)', async () => {
	const restore = platform({ Zotero: { getMainWindow: () => null }, Services: { prompt: { confirm: () => false } } });
	try {
		let prepared = 0;
		const declined = session({
			manager: {},
			corpusExportSource: async () => {
				prepared++;
				throw new Error('unreachable');
			}
		});
		await declined.runExport('corpus');
		assert.equal(prepared, 0, '不同意就直接结束');
		assert.deepEqual(declined.notices, []);

		const leaking = session({
			runExportInner: async () => {
				throw new ExportStageError('write-page', 'disk full');
			}
		});
		await leaking.runExport('diagnostics');
		assert.equal(leaking.notices.length, 1, '`void runExport()` 漏出去的异常会被静默吞掉 —— 必须变成提示');
		assert.equal(
			leaking.notices[0],
			getString('papermirror-notice-export-failed-stage', { stage: getString('papermirror-export-stage-pages') }),
			'names the stage it failed in'
		);
		const unknown = session({
			runExportInner: async () => {
				throw new Error('boom');
			}
		});
		await unknown.runExport('diagnostics');
		assert.deepEqual(unknown.notices, [getString('papermirror-notice-export-failed-stage', { stage: getString('papermirror-export-stage-unknown') })]);
	}
	finally {
		restore();
	}
});

/** 内存里的 IOUtils: `failOnWrite` 为第几次写入时抛错(0 = 不抛)。 */
function memoryIO(failOnWrite = 0): { io: G; files: Map<string, string>; removed: string[] } {
	const files = new Map<string, string>(), removed: string[] = [];
	let writes = 0;
	const io: G = {
		exists: async (p: string) => files.has(p),
		makeDirectory: async () => {},
		write: async (p: string, bytes: Uint8Array) => {
			if (++writes === failOnWrite) throw new Error('disk full');
			files.set(p, (files.get(p) ?? '') + new TextDecoder().decode(bytes));
			return bytes.length;
		},
		remove: async (p: string) => {
			removed.push(p);
			files.delete(p);
		}
	};
	return { io, files, removed };
}

function diagnosticsSession(target: string, revealed: boolean): ExportSession & { notices: string[] } {
	return session({
		manager: {},
		diagnosticsExportSource: async (version: string) => ({
			pluginVersion: version || '5.2.0-test',
			generatedAt: new Date(0),
			scope: [{ pageIndex: 0, status: 'done' }],
			summary: () => ({}),
			readPage: () => ({ page: 1 })
		}),
		resolveSavePath: async () => target,
		revealFn: () => revealed ? () => {} : undefined
	});
}

test('导出: 写到一半失败要报阶段、清掉半份文件,绝不提示成功 (2.8.8)', async () => {
	const mem = memoryIO(2);
	const restore = platform({ IOUtils: mem.io, PathUtils: { parent: (p: string) => p.replace(/\/[^/]*$/, '') } });
	try {
		const s = diagnosticsSession('/out/diag.jsonl', true);
		await s.runExport('diagnostics');
		assert.deepEqual(mem.removed, ['/out/diag.jsonl'], '半份文件被清掉');
		const last = s.notices.at(-1)!;
		const stages = ['prepare', 'summary', 'pages', 'finish'].map(k => getString(`papermirror-export-stage-${k}`));
		assert.ok(stages.some(stage => last === getString('papermirror-notice-export-failed-incomplete', { stage })), `names a stage: ${last}`);
		assert.ok(!s.notices.some(n => n.startsWith(getString('papermirror-notice-exported', { pages: 1 }))), '失败分支里不许出现成功字样');
	}
	finally {
		restore();
	}
});

test('导出: 成功后 reveal 不可用就把路径告诉用户 (2.8.8)', async () => {
	const mem = memoryIO();
	const restore = platform({ IOUtils: mem.io, PathUtils: { parent: (p: string) => p.replace(/\/[^/]*$/, '') } });
	try {
		const hidden = diagnosticsSession('/out/a.jsonl', false);
		await hidden.runExport('diagnostics');
		assert.equal(hidden.notices.at(-1), `${getString('papermirror-notice-exported', { pages: 1 })} —— /out/a.jsonl`);
		assert.ok(mem.files.get('/out/a.jsonl')?.includes('"kind":"manifest"'));
		const shown = diagnosticsSession('/out/b.jsonl', true);
		await shown.runExport('diagnostics');
		assert.equal(shown.notices.at(-1), getString('papermirror-notice-exported', { pages: 1 }), '能在访达里显示就不重复路径');
	}
	finally {
		restore();
	}
});
