// Browser-gate verdict (5.2, audit #5): pure, unit-tested in tests/unit/gateVerdict52.test.ts.
//
// The gate used to fail only on the total of shown blocks and on clipped
// pixels, so six scenes could sit below their own floor and two browser-suite
// checks could fail while the job stayed green. Now, when asked:
//   --enforce-floors  every scene must reach its own floor
//   --enforce-suite   every tests/browser check must pass
// Known exceptions live in tests/browser/gate/allowlist.json, each with the
// scope it applies to, a reason and an expiry date. An expired entry fails the
// gate, so an exception cannot quietly become permanent; an entry that no
// longer matches anything is reported so it can be removed.

/** @typedef {{ kind: 'scene'|'check', name: string, scope: string, reason: string, expires: string }} AllowEntry */

/**
 * @param {object} report  the gate report (matrix rows with scene/minimum/committed/fail, pixels, suite)
 * @param {object} o
 * @param {number} [o.minCommitted] @param {number} [o.maxClipped]
 * @param {boolean} [o.enforceFloors] @param {boolean} [o.enforceSuite]
 * @param {AllowEntry[]} [o.allowlist] @param {string} o.scope e.g. "firefox-darwin"
 * @param {string} o.today  YYYY-MM-DD
 * @returns {{ failures: string[], notes: string[] }}
 */
export function gateVerdict(report, o) {
	const failures = [], notes = [];
	const allow = (o.allowlist ?? []).filter(e => e.scope === o.scope || e.scope === '*');
	const used = new Set();
	const allowed = (kind, name) => {
		const e = allow.find(a => a.kind === kind && a.name === name);
		if (!e) return false;
		used.add(e);
		if (!(e.expires >= o.today)) {
			failures.push(`allowlist entry for ${kind} ${name} expired on ${e.expires} (${e.reason})`);
			return true;
		}
		notes.push(`allowed ${kind} ${name} until ${e.expires}: ${e.reason}`);
		return true;
	};
	const m = report.matrix ?? {};
	if (m.error) failures.push(`matrix did not run: ${String(m.error).slice(0, 120)}`);
	if (o.minCommitted !== undefined && !(m.committed >= o.minCommitted)) failures.push(`committed ${m.committed} < ${o.minCommitted}`);
	const scenes = (m.rows ?? []).map(r => r.scene);
	const dup = scenes.filter((s, i) => s !== undefined && scenes.indexOf(s) !== i);
	if (dup.length) failures.push(`duplicate scene names: ${[...new Set(dup)].join(', ')}`);
	if (o.enforceFloors) {
		for (const r of m.rows ?? []) {
			if (!r.fail) continue;
			if (!allowed('scene', r.scene)) failures.push(`scene ${r.scene} shows ${r.committed} < floor ${r.minimum}`);
		}
	}
	if (o.maxClipped !== undefined) {
		const px = report.pixels;
		if (!(px?.clippedPixels <= o.maxClipped)) failures.push(`clipped pixels ${px?.clippedPixels} > ${o.maxClipped}`);
		// A pixel count is only evidence for four phases if the phases changed the render.
		if (px && px.phaseEffective < px.pagesRendered) failures.push(`phases moved the raster on ${px.phaseEffective} of ${px.pagesRendered} pages`);
	}
	if (o.enforceSuite) {
		const s = report.suite ?? {};
		if (s.error) failures.push(`browser suite did not run: ${String(s.error).slice(0, 120)}`);
		for (const f of s.failed ?? []) if (!allowed('check', f.name)) failures.push(`browser check ${f.name} failed: ${f.error}`);
	}
	for (const e of allow) if (!used.has(e)) notes.push(`allowlist entry ${e.kind} ${e.name} matched nothing — remove it`);
	return { failures, notes };
}
