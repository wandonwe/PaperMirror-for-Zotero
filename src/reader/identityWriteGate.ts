/**
 * 设置窗口改配置时的落盘闸 (5.2, 审核 D-01).
 *
 * The menu path quiesces first and changes the pref after, so nothing finishes
 * under the old configuration and is saved under the new one. The settings
 * window changes the pref first; the session restarts 400 ms later (debounced).
 * A page that finished in that window was translated under the OLD settings
 * but saved under the NEW cache identity (glossary, temperature, prompt …),
 * where it then passed for a translation made with the new ones.
 *
 * From the moment an identity pref changes outside the menu path until the
 * restart has drained the in-flight work, nothing is written to the page
 * cache, the segment store or the sentence-unit store. The restart translates
 * those pages again under the new identity anyway.
 */
export class IdentityWriteGate {
	private closed = false;

	/** An identity pref changed; `applying` is true on the menu path (already quiesced). */
	prefChanged(applying: boolean): void {
		if (!applying) this.closed = true;
	}

	/** The quiesce + restart for the new configuration has drained the old work. */
	restarted(): void {
		this.closed = false;
	}

	get writesAllowed(): boolean {
		return !this.closed;
	}
}
