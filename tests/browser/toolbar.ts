import { TranslationPane } from '../../src/ui/translationPane';
import { getString } from '../../src/utils/l10n';
export function checkToolbar(): void {
	const zh = {
		syncScroll: '同步滚动',
		viewArticle: '完整文章流',
		viewPage: '整页对照',
		explainSelection: '解析',
		terms: '术语',
		close: '关闭',
		settings: '设置',
		more: '更多'
	};
	// 5.2.3: English labels are much longer ("Synchronize scrolling") — the bar
	// overflowed on device at widths the Chinese labels fit.
	const en = {
		syncScroll: getString('papermirror-prefs-syncscroll'),
		viewArticle: getString('papermirror-view-article'),
		viewPage: getString('papermirror-view-page'),
		explainSelection: getString('papermirror-explain-selection'),
		terms: getString('papermirror-terms'),
		close: getString('papermirror-close'),
		settings: getString('papermirror-settings'),
		more: getString('papermirror-more')
	};
	for (const labels of [zh, en]) {
		const strings = new Proxy(labels as any, { get: (o, k) => o[k] ?? String(k) });
		for (const width of [1100, 900, 820, 744, 700, 640, 600, 520, 460, 390]) {
			for (const [source, target] of [['English', '简体中文'], ['Deutsch', '한국어'], ['简体中文', '繁體中文'], ['自动', '自动']]) {
				const host = document.createElement('div');
				host.className = 'pm-bilingual-pane';
				host.style.cssText = `width:${width}px;height:300px;position:relative`;
				document.body.append(host);
				const pane = new TranslationPane(host, 'test', strings, new Proxy({} as any, { get: () => () => {} }));
				pane.setLanguageCodes('en', 'zh-CN');
				pane.setLanguagePair(source!, target!);
				pane.setProviderInfo('DeepSeek 深度求索 Very Long Engine Name', 'deepseek');
				const bar = host.querySelector('.pm-bar') as HTMLElement;
				const outer = bar.getBoundingClientRect();
				for (const button of bar.querySelectorAll('button')) {
					const rect = button.getBoundingClientRect();
					if (rect.width && (rect.right > outer.right + 1 || rect.left < outer.left - 1)) {
						throw Error(
							`Toolbar clips button at ${width}: ${button.title} ${rect.right - outer.right} ${
								JSON.stringify([...bar.children].map(c => ({ cl: c.className, w: c.getBoundingClientRect().width })))
							}`
						);
					}
				}
				for (const control of bar.querySelectorAll<HTMLElement>('button, [role="switch"]')) {
					const rect = control.getBoundingClientRect();
					if (!rect.width) continue;
					if (Math.abs(rect.height - 28) > .1 || Math.abs(rect.top + rect.height / 2 - (outer.top + outer.height / 2)) > .1) {
						throw Error(`Toolbar control is not aligned at ${width}: ${control.className} ${rect.height}`);
					}
					if (rect.width < 28 - .1) throw Error(`Toolbar target too narrow at ${width}: ${control.className} ${rect.width}`);
				}
				if (width <= 860 && getComputedStyle(host.querySelector('.pm-provider-name')!).display !== 'none') {
					throw Error('Provider label uses window width instead of pane width');
				}
				// 5.2.3: collapse no more than needed — one step less must clip (on device
				// the labels were hidden in a 644px pane that had room for them).
				const level = [1, 2, 3, 4, 5].filter(i => bar.classList.contains(`pm-fit-${i}`)).pop() ?? 0;
				if (labels === en && width === 744 && level > 3) {
					throw Error(`English bar at 744 hid the action labels (step ${level}); hiding the sync label is enough`);
				}
				if (level > 0) {
					bar.classList.remove(`pm-fit-${level}`);
					const right = bar.getBoundingClientRect().right;
					const clips = [...bar.querySelectorAll('button')].some(b => b.getBoundingClientRect().width && b.getBoundingClientRect().right > right + 1);
					bar.classList.add(`pm-fit-${level}`);
					if (!clips) throw Error(`Toolbar collapsed to step ${level} at ${width} without needing it`);
				}
				// 5.2.3: menus hug their longest item (the 190px minimum left a wide empty strip).
				if (width === 900) {
					(bar.querySelector('.pm-brand-button') as HTMLElement).click();
					const menu = host.querySelector('.pm-bar-menu') as HTMLElement | null;
					if (!menu) throw Error('Mode menu did not open');
					const labels = [...menu.querySelectorAll<HTMLElement>('.pm-bar-menu-label')];
					const widest = Math.max(...labels.map(l => l.getBoundingClientRect().width));
					const row = menu.querySelector('.pm-bar-menu-item') as HTMLElement;
					const rs = getComputedStyle(row), ms = getComputedStyle(menu);
					const chrome = parseFloat(rs.paddingLeft) + parseFloat(rs.paddingRight) + parseFloat(ms.paddingLeft) + parseFloat(ms.paddingRight)
						+ parseFloat(ms.borderLeftWidth) + parseFloat(ms.borderRightWidth);
					const slack = menu.getBoundingClientRect().width - widest - chrome;
					if (slack > Math.max(4, 120 - widest - chrome)) throw Error(`Menu leaves ${slack.toFixed(1)}px empty after its longest item`);
				}
				pane.destroy();
				host.remove();
			}
		}
	}
}
