/**
 * TRACE 6.0 (A1) · which pipeline an evaluation scores. By default the one the
 * plugin runs: image rectangles as obstacles and DEFAULT_REFINERS on. The
 * flags turn parts off (`--rules-only`, `--no-images`) or name the refiners
 * (`--refiners a,b`); the older `--refine on --enable-…` spelling still works.
 */
import { DEFAULT_REFINERS, parseRefinerList } from '../reader/refine/builtin';

export interface EvalConfig {
	images: boolean;
	refiners: string[];
	/** Refiners run but change nothing (diagnostics only). */
	shadow: boolean;
}

/**
 * The command line without the `--vs` value: `--vs "--rules-only"` arrives as
 * its own argument, which the main configuration must not read as its own flag
 * (it did: both sides were scored rules-only and every difference was 0).
 */
export function withoutVs(argv: readonly string[]): string[] {
	const i = argv.indexOf('--vs');
	return i < 0 ? [...argv] : [...argv.slice(0, i), ...argv.slice(i + 2)];
}

export function evalConfigFromArgs(argv: readonly string[]): EvalConfig {
	const has = (n: string) => argv.includes(`--${n}`);
	const value = (n: string) => {
		const i = argv.indexOf(`--${n}`);
		return i >= 0 ? argv[i + 1] : undefined;
	};
	const legacy = has('refine') ? value('refine') : undefined;
	const refiners = has('rules-only')
		? []
		: value('refiners') !== undefined
		? parseRefinerList(value('refiners'))
		: legacy === 'on' || legacy === 'shadow'
		? [
			...(has('enable-table-spill') ? ['table-spill'] : []),
			...(has('enable-rotated-table') ? ['rotated-table'] : []),
			...(has('enable-figure-labels') ? ['figure-labels'] : [])
		]
		: [...DEFAULT_REFINERS];
	return { images: !has('no-images'), refiners, shadow: legacy === 'shadow' };
}
