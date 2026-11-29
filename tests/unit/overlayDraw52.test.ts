/**
 * 覆盖层 drawPage 的行为测试 (5.2, 审核 AH-3)。
 *
 * 取代 overlayAttachOrder.test.ts 里三条按源码顺序断言的结构闸: 层先入文档再
 * 渲染、新层落地后才摘旧层、页节点在渲染期间被换掉时撤层并重排。这里用一棵
 * 极小的假 DOM 驱动真实的 PdfOverlay.drawPage。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PdfOverlay } from '../../src/reader/pdfOverlay';

class El {
	children: El[] = [];
	parent: El | null = null;
	attrs = new Map<string, string>();
	style: Record<string, string> = {};
	className = '';
	connected = false;
	clientWidth = 0;
	clientHeight = 0;
	get isConnected(): boolean {
		return this.connected || !!this.parent?.isConnected;
	}
	appendChild(c: El): El {
		c.parent = this;
		this.children.push(c);
		return c;
	}
	remove(): void {
		if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this);
		this.parent = null;
	}
	setAttribute(k: string, v: string): void {
		this.attrs.set(k, v);
	}
	getAttribute(k: string): string | null {
		return this.attrs.get(k) ?? null;
	}
	getBoundingClientRect(): { height: number } {
		return { height: this.clientHeight };
	}
	querySelectorAll(sel: string): El[] {
		const cls = sel.replace(/^\./, '');
		return this.children.filter(c => c.className === cls);
	}
	querySelector(sel: string): El | null {
		return this.querySelectorAll(sel)[0] ?? null;
	}
	addEventListener(): void {}
}

function pageDiv(): El {
	const d = new El();
	d.connected = true;
	d.clientWidth = 600;
	d.clientHeight = 800;
	return d;
}

function harness(result: string) {
	const frames: (() => void)[] = [];
	const doc = {
		createElement: () => new El(),
		defaultView: {
			requestAnimationFrame: (cb: () => void) => {
				frames.push(cb);
				return 0;
			}
		}
	};
	let div = pageDiv();
	const viewport = { width: 600, height: 800, rotation: 0, convertToViewportPoint: (x: number, y: number) => [x, y] };
	const reader = {
		_internalReader: {
			_primaryView: {
				_iframeWindow: { document: doc, PDFViewerApplication: { pdfViewer: { pagesRotation: 0, getPageView: () => ({ div, viewport }) } } }
			}
		}
	};
	const seenAtRender: { connected: boolean; parent: El | null }[] = [];
	let finish: (r: string) => void = () => {};
	const redraws: number[] = [];
	const overlay = Object.assign(Object.create(PdfOverlay.prototype), {
		reader,
		pages: new Map([[0, {}]]),
		drawnSignature: new Map(),
		inFlight: new Map(),
		inFlightGeometry: new Map(),
		displayMode: 'translation',
		peekOnHover: false,
		destroyed: false,
		enabled: true,
		applyPaperColour: () => {},
		bindPeekHover: () => {},
		scheduleRedraw: (p: number) => {
			redraws.push(p);
		},
		renderer: (_p: number, layer: El) => {
			seenAtRender.push({ connected: layer.isConnected, parent: layer.parent });
			return new Promise<string>(r => {
				finish = r;
			});
		}
	}) as { drawPage(p: number): void };
	return {
		overlay,
		frames,
		redraws,
		seenAtRender,
		get div() {
			return div;
		},
		swapDiv: () => {
			div = pageDiv();
		},
		finish: async () => {
			finish(result);
			for (let i = 0; i < 5; i++) await Promise.resolve();
		},
		runFrames: () => {
			while (frames.length) frames.shift()!();
		}
	};
}

const layers = (div: El) => div.querySelectorAll('.pm-overlay-layer');

test('渲染之前层已经进了文档 —— 严格页的量测只对在文档里的节点有效 (2.5.2 / 3.1.0)', async () => {
	const h = harness('translated');
	h.overlay.drawPage(0);
	assert.equal(h.seenAtRender.length, 1);
	assert.equal(h.seenAtRender[0]!.connected, true, '游离子树上的量测恒为 0,一个块都不会提交');
	assert.equal(h.seenAtRender[0]!.parent, h.div);
	await h.finish();
});

test('新层有译文之后才摘旧层,且要等两帧;没有译文就新旧一起撤 (3.1.0)', async () => {
	const ok = harness('translated');
	const old = new El();
	old.className = 'pm-overlay-layer';
	ok.div.appendChild(old);
	ok.overlay.drawPage(0);
	assert.equal(layers(ok.div).length, 2, '渲染期间旧层留在页上 —— 不露一帧原文');
	await ok.finish();
	assert.equal(layers(ok.div).length, 2, '提交后的两帧内仍不摘');
	ok.runFrames();
	assert.deepEqual(layers(ok.div).map(l => l === old), [false], '只剩新层');

	const none = harness('original');
	const stale = new El();
	stale.className = 'pm-overlay-layer';
	none.div.appendChild(stale);
	none.overlay.drawPage(0);
	await none.finish();
	assert.equal(layers(none.div).length, 0, '原文页不许盖一张原文副本,过期译文也要撤');
});

test('页节点在渲染期间被换掉: 撤层并排重画,不在死节点上留层', async () => {
	const h = harness('translated');
	h.overlay.drawPage(0);
	const first = h.div;
	h.swapDiv();
	await h.finish();
	assert.equal(layers(first).length, 0, '旧节点上的层撤走');
	assert.deepEqual(h.redraws, [0], '并且排重画到新节点');
});
