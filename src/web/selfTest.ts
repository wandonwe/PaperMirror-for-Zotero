/**
 * TRACE 6.0 (iOS M3a): the iOS platform checked from the page, through the
 * core's own functions (prefs, credential store, HTTP client) and the bridge.
 * Run by the reader when its hash has selftest=<mock server URL>
 * (scripts/ios/mock-server.mjs in CI); results go to the app as
 * { type: 'selftest', results }.
 */
import { platform } from '../platform';
import { getPref, setPref } from '../utils/prefs';
import { clearKeyCache, deleteApiKey, getApiKey, setApiKey } from '../security/credentialStore';
import { requestJSON } from '../translation/providers/httpClient';
import { call } from './iosPlatform';

type Results = Record<string, string>;

// Non-ASCII samples, escaped (interface code holds no Chinese literals): "attention", "hello".
const CJK = '\u6ce8\u610f\u529b', HELLO = '\u4f60\u597d hello';

async function check(results: Results, name: string, run: () => Promise<boolean | string>): Promise<void> {
	try {
		const r = await run();
		results[name] = r === true ? 'ok' : r === false ? 'failed' : r;
	}
	catch (e) {
		results[name] = `error: ${String((e as Error)?.message ?? e)}`;
	}
}

const rejects = async (p: Promise<unknown>): Promise<boolean> => p.then(() => false, () => true);

export async function selfTest(mock: string): Promise<Results> {
	const results: Results = {};
	await check(results, 'platform', async () => platform().id === 'ios');
	await check(results, 'prefs', async () => {
		const before = getPref<boolean>('debugLogging', false);
		setPref('debugLogging', true);
		const local = getPref<boolean>('debugLogging', false) === true;
		await new Promise(r => setTimeout(r, 100));
		const stored = (await call('prefs.get', { key: 'bilingualReader.debugLogging' })) === true;
		setPref('debugLogging', before);
		return local && stored ? true : `local ${local}, stored ${stored}`;
	});
	await check(results, 'secrets', async () => {
		const saved = await setApiKey('pm-selftest', 'sk-selftest-123');
		clearKeyCache();
		const read = await getApiKey('pm-selftest');
		await deleteApiKey('pm-selftest');
		clearKeyCache();
		const gone = await getApiKey('pm-selftest');
		const inPrefs = JSON.stringify(Object.values((globalThis as unknown as { __pmBoot?: { prefs: object } }).__pmBoot?.prefs ?? {})).includes(
			'sk-selftest'
		);
		return read === 'sk-selftest-123' && !gone && !inPrefs
			? true
			: `saved ${JSON.stringify(saved)}, read ${read ? 'yes' : 'no'}, gone ${!gone}, inPrefs ${inPrefs}`;
	});
	await check(results, 'http.get', async () => {
		const r = await platform().http!.request('GET', `${mock}/ping`, { headers: {}, body: null, timeoutMs: 5000 });
		return r.status === 200 && r.text === 'pong' ? true : `${r.status} ${r.text.slice(0, 40)}`;
	});
	await check(results, 'http.core', async () => {
		const r = await requestJSON(`${mock}/echo`, {
			method: 'POST',
			headers: { 'X-PM': 'selftest' },
			body: { a: 1, text: CJK },
			timeoutMs: 5000,
			allowInsecureHTTP: true
		});
		const j = r.json as { headers?: Record<string, string>; body?: { a?: number; text?: string } };
		return r.status === 200 && j.headers?.['x-pm'] === 'selftest' && j.body?.a === 1 && j.body?.text === CJK ? true : JSON.stringify(j).slice(0, 120);
	});
	await check(
		results,
		'http.refused',
		async () => rejects(platform().http!.request('GET', 'http://example.com/', { headers: {}, body: null, timeoutMs: 5000 }))
	);
	await check(results, 'http.cancel', async () => {
		const ac = new AbortController(), started = Date.now();
		setTimeout(() => ac.abort(), 200);
		const failed = await rejects(platform().http!.request('GET', `${mock}/slow`, { headers: {}, body: null, timeoutMs: 10000, signal: ac.signal }));
		return failed && Date.now() - started < 3000 ? true : `rejected ${failed} after ${Date.now() - started} ms`;
	});
	await check(results, 'files', async () => {
		const { files, paths } = platform();
		const dir = paths.join(paths.dataDir(), 'selftest');
		const text = paths.join(dir, 'a.txt'), bin = paths.join(dir, 'b.bin');
		await files.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
		await files.writeUTF8(text, HELLO);
		await files.write(bin, new Uint8Array([0, 255, 1, 128]));
		const okText = (await files.readUTF8(text)) === HELLO;
		const okBin = Array.from(await files.read(bin)).join(',') === '0,255,1,128';
		const children = await files.getChildren(dir);
		const size = (await files.stat(bin))?.size === 4;
		await files.remove(dir, { recursive: true });
		const gone = !(await files.exists(text));
		const outside = await rejects(files.readUTF8('/etc/hosts'));
		const ok = okText && okBin && children.length === 2 && size && gone && outside;
		return ok ? true : JSON.stringify({ okText, okBin, children: children.length, size, gone, outside });
	});
	return results;
}
