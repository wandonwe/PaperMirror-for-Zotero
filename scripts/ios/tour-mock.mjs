// Design review only: a stand-in model that answers in plausible Chinese (no real translation), and in errors.
import { createServer } from 'node:http';
const TEXT = '本研究回顾性纳入了接受光子计数探测器成像的患者并比较不同重建参数下的图像质量与诊断准确性结果显示低能量虚拟单能图像能够明显提高血管强化程度同时保持较低的噪声水平两名放射科医师独立完成评分一致性良好这些发现提示该方法有助于减少对比剂用量并改善细小血管的显示但仍需要多中心前瞻性研究进一步验证其临床价值模型仅依赖注意力机制完全摒弃了循环与卷积结构训练时间显著缩短且更易于并行';
let at = 0, fixed = false;
const take = n => { let s = ''; for (let i = 0; i < n; i++) { s += TEXT[at++ % TEXT.length]; } return s; };
const zh = t => t.replace(/[A-Za-z][A-Za-z'’\-]*(?:\s+[A-Za-z][A-Za-z'’\-]*)*/g, m => { const n = Math.max(2, Math.round(m.length * 0.42)); let s = take(n); if (n > 26) s = s.replace(/(.{14,20})/g, '$1，').replace(/，$/, ''); return s; }).replace(/ (?=[\u4e00-\u9fff])|(?<=[\u4e00-\u9fff，]) /g, '').replace(/,(?=[\u4e00-\u9fff])/g, '，').replace(/\.(?=[\u4e00-\u9fff]|$)/g, '。');
createServer((req, res) => {
	let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
		res.setHeader('Content-Type', 'application/json');
		let body = {}; try { body = JSON.parse(raw); } catch {}
		if (/fix$/.test(req.url)) { fixed = true; return res.end('{}'); } if (/break$/.test(req.url)) { fixed = false; return res.end('{}'); }
		if (!/chat\/completions$/.test(req.url)) { res.statusCode = 404; return res.end('{}'); }
		const model = String(body.model);
		if (model === 'bad-key') { res.statusCode = 401; return res.end('{"error":{"message":"invalid api key","code":"invalid_api_key"}}'); }
		if ((model === 'busy' && !fixed)) { res.statusCode = 429; return res.end('{"error":{"message":"rate limit"}}'); }
		const content = String((body.messages ?? []).at(-1)?.content ?? '');
		let p = null; try { p = JSON.parse(content); } catch {}
		let answer;
		if (Array.isArray(p?.blocks)) answer = JSON.stringify({ translations: p.blocks.filter(b => model !== 'holes' || fixed || String(b.text ?? '').length % 4).map(b => { let t = zh(String(b.text ?? '')); return { id: b.id, translatedText: t }; }) });
		else answer = '【句子结构】\n主句说明研究设计，后面的分词短语补充比较的对象；阅读时先抓主句，再看限定条件。\n【关键术语】\nattention mechanism：注意力机制，按相关程度给输入的不同位置分配权重。\nparallelizable：可并行化，指运算能同时进行。\n【缩写】\nBLEU：机器翻译质量的自动评分指标。';
		const out = JSON.stringify({ id: 'x', object: 'chat.completion', model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: answer } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
		setTimeout(() => res.end(out), model === 'slow' ? 9000 : 150);
	});
}).listen(8799, '127.0.0.1', () => console.log('tour mock'));
