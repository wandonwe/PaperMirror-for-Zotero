import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 2.5.2: 覆盖模式的字号阶梯从来没真正跑过。
 *
 * drawPage 把整层 layer 建好后才 view.div.appendChild(layer),而字号测量循环
 * 排在 appendChild **之前** —— 量的是一棵游离子树。游离子树上
 * getBoundingClientRect().height / scrollHeight / scrollWidth / clientWidth
 * 全部返回 0,fits() 在第 0 级阶梯就恒真:每个框都拿到最大字号,永不收缩,
 * data-pm-overflow 永不置位,.pm-overlay-box 的 overflow:hidden 把译文裁掉。
 * 源码注释「Measure only after everything is in the document」当时是**假的**。
 *
 * drawPage 的顺序现在由 overlayDraw52.test.ts 用假 DOM 驱动真实代码来测。
 */

const src = readFileSync(join(process.cwd(), 'src/reader/pdfOverlay.ts'), 'utf8');

// 层先入文档再渲染、新层落地后才摘旧层、页节点被换掉时撤层: 5.2 起是行为测试,
// tests/unit/overlayDraw52.test.ts。下面只留 CSS 与接线两条。

test('严格页的底图副本在覆盖层里藏起来、纸色透明 (3.1.0)', () => {
	assert.match(src, /\.pm-repage-canvas \{\s*visibility: hidden;/, '底图副本 visibility:hidden');
	assert.match(src, /\.pm-repage \{[^}]*background: transparent !important/, '严格页的行内纸色必须被覆盖为透明');
});

test('覆盖层与面板共用同一个页面渲染器 (3.1.0)', () => {
	const session = readFileSync(join(process.cwd(), 'src/reader/readerSession.ts'), 'utf8');
	assert.match(
		session,
		/this\.overlay\.setPageRenderer\(\(pageIndex, host, width, signal\) => this\.renderDocPage\(pageIndex, host, width, signal\)\)/,
		'两种模式必须走同一个 renderDocPage —— 否则同一页译出两种结果'
	);
	assert.match(session, /this\.pane\.setPageRenderer\(\(pageIndex, slot, width, signal\) => this\.renderDocPage\(pageIndex, slot, width, signal\)\)/);
	// 旧引擎的"裁掉 + 省略号"不许回来。
	assert.ok(!/data-pm-overflow/.test(src), '覆盖层不再有省略号截断');
	assert.ok(!/fitFontSize\(/.test(src), '覆盖层不再有自己的字号阶梯');
});

test('覆盖模式下隐藏的面板不泵 —— 两个表面共用渲染世代 (3.1.0)', () => {
	const pane = readFileSync(join(process.cwd(), 'src/ui/translationPane.ts'), 'utf8');
	const session = readFileSync(join(process.cwd(), 'src/reader/readerSession.ts'), 'utf8');
	assert.match(pane, /windowOf: \(\) => \{\s*if \(!this\.surfaceActive \|\|/, 'display:none 的面板 clientHeight=0,可视范围仍会算出一页;不可见就不能进泵');
	assert.match(
		pane,
		/setSurfaceActive\(active: boolean\): void \{[\s\S]*?this\.pump\.cancelAll\(\);[\s\S]*?this\.slotDirty\[i\] = true;/,
		'隐藏时取消在飞;重新可见时所有槽标脏(隐藏期间覆盖层可能接管了同页的世代)'
	);
	const apply = session.slice(session.indexOf('private applyViewMode(): void {'));
	const overlayCase = apply.slice(apply.indexOf("case 'overlay':"), apply.indexOf("case 'split':"));
	const a = overlayCase.indexOf('this.pane?.setSurfaceActive(false)');
	const b = overlayCase.indexOf('this.applyOverlay(true, false)');
	assert.ok(a > 0 && b > a, '先停面板的泵,再开覆盖层');
	assert.match(apply.slice(apply.indexOf("case 'split':"), apply.indexOf('this.renderTopTask();')), /this\.pane\?\.setSurfaceActive\(true\)/);
});
