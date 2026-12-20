/**
 * TRACE 6.0 (iOS M4b): the page's strings (kept-original marks, block tips,
 * error lines) in the app's language. The app passes the language it runs in
 * (Bundle.main.preferredLocalizations) as window.__pmBoot.locale; the plugin's
 * FTL files are the one source, English for anything missing.
 */
import zhCN from '../../locale/zh-CN/papermirror.ftl';
import zhTW from '../../locale/zh-TW/papermirror.ftl';
import { useStrings } from '../utils/l10n';

export type AppLocale = 'en' | 'zh-CN' | 'zh-TW';

/** zh-Hans / zh-CN / zh-SG → zh-CN; zh-Hant / zh-TW / zh-HK / zh-MO → zh-TW; else en. */
export function appLocale(tag: string | undefined | null): AppLocale {
	const t = (tag ?? '').toLowerCase().replace('_', '-');
	if (!t.startsWith('zh')) return 'en';
	return /hant|-tw|-hk|-mo/.test(t) ? 'zh-TW' : 'zh-CN';
}

export function applyAppLocale(tag: string | undefined | null): AppLocale {
	const locale = appLocale(tag);
	if (locale === 'zh-CN') useStrings(zhCN);
	else if (locale === 'zh-TW') useStrings(zhTW);
	else useStrings('');
	// The page's lang stays as it is: it picks the CJK fonts the layout was measured with.
	return locale;
}
