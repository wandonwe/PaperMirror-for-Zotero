/**
 * One activation, one call (5.2, 实机验收): a XUL <button> fires both `command`
 * and `click` for a single press. Listening to both ran every settings button
 * twice — two connection tests, and in 5.2 two stacked 「清除全部翻译缓存」
 * confirmations, the second hidden behind the first and blocking Zotero.
 * Both events of one press arrive in the same task, so the second is dropped
 * until the next task.
 */
export function onActivate(el: Pick<EventTarget, 'addEventListener'> | null | undefined, handler: () => void, defer: (fn: () => void) => void = fn => {
	setTimeout(fn, 0);
}): void {
	if (!el) return;
	let armed = true;
	const fire = (): void => {
		if (!armed) return;
		armed = false;
		defer(() => {
			armed = true;
		});
		handler();
	};
	el.addEventListener('command', fire);
	el.addEventListener('click', fire);
}
