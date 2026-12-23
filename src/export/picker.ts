/**
 * The save dialog's result, and the nsIFilePicker values its Zotero version
 * reads (TRACE 6.0 iOS M1b: a module of its own, with no imports, so the
 * Zotero platform can build the dialog without importing fileSink).
 */
/**
 * `nsIFilePicker` 的三个返回值与 modeSave —— **写死数值**。
 *
 * 2.8.9 真机教训: 这些常量在不同包装上不一定读得到(`fp.returnCancel` 是
 * undefined),而拿 undefined 去比较,任何取值都成了"不是取消",于是**取消被当成
 * 选好了**。数值是 XPCOM 接口的稳定契约,直接写死比读一个可能不存在的属性可靠。
 */
export const RETURN_OK = 0;
export const RETURN_CANCEL = 1;
export const RETURN_REPLACE = 2;
export const MODE_SAVE = 1;

/**
 * 从 picker 的 `file` 里安全地取出路径。
 *
 * 三种形态都认: Zotero 包装给的是**路径字符串**,裸 XPCOM 给的是 nsIFile(取
 * `.path`),取消后可能是 null、空串,**也可能一读就抛**(2.8.9 真机上就是它把
 * "用户取消"变成了"没有对话框")。任何情况下都不抛。
 */
export function pickerPath(file: unknown): string | null {
	try {
		if (typeof file === 'string') {
			return file || null;
		}
		const path = (file as { path?: unknown } | null | undefined)?.path;
		return typeof path === 'string' && path ? path : null;
	}
	catch {
		return null;
	}
}

export interface PickerHandle {
	/** 拉起对话框并等用户选完。 */
	show(): Promise<'ok' | 'cancel'>;
	/** 用户选定的路径;取消或没选时为 null。 */
	path(): string | null;
}
