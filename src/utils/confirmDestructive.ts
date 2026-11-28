/**
 * 破坏性操作的确认 (5.2, 审核 G1 / G 已排除项): ask before something that
 * cannot be undone. Uses the platform prompt service, then the window's own
 * confirm(); when neither can be shown the answer is NO — a destructive action
 * never runs because the question could not be asked.
 */
export function confirmDestructive(win: unknown, title: string, body: string): boolean {
	try {
		const prompt = (globalThis as { Services?: { prompt?: { confirm(parent: unknown, title: string, text: string): boolean } } }).Services?.prompt;
		if (prompt) return prompt.confirm(win ?? null, title, body) === true;
		const own = (win as { confirm?: (text: string) => boolean } | null)?.confirm;
		if (typeof own === 'function') return own.call(win, `${title}\n\n${body}`) === true;
	}
	catch { /* fall through */ }
	return false;
}
