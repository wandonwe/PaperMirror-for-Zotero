/**
 * 5.4: one table for "is this a machine-translation engine?".
 *
 * Before, five places each listed the engine ids themselves (model catalogue,
 * zero-setup availability, the free-MT and paid-MT concurrency bands, and the
 * session's raw-translate shortcut). Adding an engine meant finding all five.
 *
 * Machine-translation engines are fixed services, not prompt-driven: they take
 * no model choice, ignore character budgets and sentence-unit prompts, and are
 * translated raw. The free ones need no setup at all and run as a single lane.
 * Pure; no Zotero or DOM.
 */

export interface MachineTranslationTraits {
	/** Works without any setup — no key, no address (unofficial free endpoints). */
	free: boolean;
}

export const MACHINE_TRANSLATION_ENGINES: Readonly<Record<string, MachineTranslationTraits>> = Object.freeze({
	'bing-free': { free: true },
	'google-free': { free: true },
	deepl: { free: false }
});

/** A fixed machine-translation service (not an LLM). */
export function isMachineTranslationEngine(id: string): boolean {
	return Object.prototype.hasOwnProperty.call(MACHINE_TRANSLATION_ENGINES, id);
}

/** A free machine-translation engine: zero setup, one lane, never in the parallel pool. */
export function isFreeMachineTranslation(id: string): boolean {
	return isMachineTranslationEngine(id) && MACHINE_TRANSLATION_ENGINES[id]!.free;
}

/** A paid machine-translation service (needs a key, but still not prompt-driven). */
export function isPaidMachineTranslation(id: string): boolean {
	return isMachineTranslationEngine(id) && !MACHINE_TRANSLATION_ENGINES[id]!.free;
}
