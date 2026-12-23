// TRACE 6.0 (iOS M3a): a local HTTP server for the simulator's platform
// self-test: GET /ping → "pong"; POST /echo → { headers, body }; GET /slow
// answers after 5 s (to be cancelled). M3b: POST …/chat/completions answers
// like an OpenAI-compatible model in the plugin's own protocol, with a stand-in
// "translation": every Latin word becomes 词 (word); numbers, symbols and
// citations stay, so the core's checks run for real. No real model is called.
//   node scripts/ios/mock-server.mjs [port]
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8787);
const WORD = '\u8bcd'; // 词
// M3c: MOCK_LONG=1 makes first translations three times as long (so some do not
// fit); a block with "charBudget" (the plugin's shorter-text request) gets a
// text within that budget.
const LONG = process.env.MOCK_LONG === '1';
// M5d: MOCK_DELAY_MS answers each translation that much later (a slow model), so a
// whole-paper run is still going when the app is put away.
const DELAY = Number(process.env.MOCK_DELAY_MS ?? 0);
const fakeOnce = text => text.replace(/[A-Za-z][A-Za-z'’-]*/g, WORD).replace(/(\S) (?=\S)/g, (m, a) => (a === WORD ? a : m));
const fake = (text, budget) => {
	const once = fakeOnce(text);
	if (typeof budget === 'number' && budget > 0) return [...once].slice(0, Math.max(4, budget - 1)).join('');
	return LONG ? `${once}${once}${once}` : once;
};
export const requests = [];

function chat(body) {
	const messages = body.messages ?? [];
	const content = String(messages.at(-1)?.content ?? '');
	let payload = null;
	try {
		payload = JSON.parse(content);
	} catch { /* plain request */ }
	let answer;
	if (payload && Array.isArray(payload.blocks)) {
		answer = JSON.stringify({ translations: payload.blocks.map(b => ({ id: b.id, translatedText: fake(String(b.text ?? ''), b.charBudget) })) });
	}
	else {
		answer = fake(payload && typeof payload.text === 'string' ? payload.text : content);
	}
	requests.push({
		blocks: payload?.blocks?.length ?? 1,
		model: body.model,
		budgeted: (payload?.blocks ?? []).filter(b => typeof b.charBudget === 'number').length
	});
	return {
		id: 'mock',
		object: 'chat.completion',
		model: body.model,
		choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: answer } }],
		usage: { prompt_tokens: content.length, completion_tokens: answer.length, total_tokens: content.length + answer.length }
	};
}

createServer((req, res) => {
	let body = '';
	req.on('data', c => (body += c));
	req.on('end', () => {
		const raw = body;
		if (req.url === '/ping') return res.end('pong');
		if (req.url === '/echo') {
			res.setHeader('Content-Type', 'application/json');
			let parsed = null;
			try {
				parsed = JSON.parse(body);
			} catch {
				parsed = body;
			}
			return res.end(JSON.stringify({ headers: req.headers, body: parsed }));
		}
		if (req.url === '/slow') return setTimeout(() => res.end('late'), 5000);
		if (req.method === 'POST' && /\/chat\/completions$/.test(req.url ?? '')) {
			res.setHeader('Content-Type', 'application/json');
			let body = {};
			try {
				body = JSON.parse(raw);
			} catch { /* empty */ }
			const out = chat(body);
			console.log(`chat: ${requests.at(-1).blocks} block(s)`);
			if (DELAY > 0) return setTimeout(() => res.end(JSON.stringify(out)), DELAY);
			return res.end(JSON.stringify(out));
		}
		if (req.url === '/stats') {
			return res.end(
				JSON.stringify({
					chat: requests.length,
					blocks: requests.reduce((n, r) => n + r.blocks, 0),
					budgeted: requests.reduce((n, r) => n + r.budgeted, 0)
				})
			);
		}
		res.statusCode = 404;
		res.end('not found');
	});
}).listen(port, '127.0.0.1', () => console.log(`mock server on http://127.0.0.1:${port}`));
