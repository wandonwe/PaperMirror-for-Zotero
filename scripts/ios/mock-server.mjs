// TRACE 6.0 (iOS M3a): a local HTTP server for the simulator's platform
// self-test: GET /ping → "pong"; POST /echo → { headers, body }; GET /slow
// answers after 5 s (to be cancelled).   node scripts/ios/mock-server.mjs [port]
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8787);
createServer((req, res) => {
	let body = '';
	req.on('data', c => (body += c));
	req.on('end', () => {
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
		res.statusCode = 404;
		res.end('not found');
	});
}).listen(port, '127.0.0.1', () => console.log(`mock server on http://127.0.0.1:${port}`));
