import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error plain ESM script without types
import { gateVerdict } from '../../scripts/lib/gateVerdict.mjs';

const report = (over: Record<string, unknown> = {}) => ({
	matrix: {
		committed: 421,
		rows: [{ scene: 'f0:p35@1', minimum: 30, committed: 30, fail: false }, { scene: 'f0:p35@0.75', minimum: 30, committed: 26, fail: true }]
	},
	pixels: { clippedPixels: 0, phaseEffective: 21, pagesRendered: 21 },
	suite: { checks: 22, failed: [{ name: 'checkRealTranslations', error: 'Error: regressed' }] },
	...over
});
const base = { scope: 'firefox-darwin', today: '2026-11-29', minCommitted: 417, maxClipped: 0 };

test('gate verdict: totals alone no longer hide a scene below its floor or a failed check (5.2, 审核 #5)', () => {
	// The old rule: only the total and the pixels. Green.
	assert.deepEqual(gateVerdict(report(), base).failures, []);
	// Enforced: red on the scene and on the check.
	const v = gateVerdict(report(), { ...base, enforceFloors: true, enforceSuite: true });
	assert.equal(v.failures.length, 2, v.failures.join('\n'));
	assert.match(v.failures[0]!, /f0:p35@0\.75 shows 26 < floor 30/);
	assert.match(v.failures[1]!, /checkRealTranslations/);
});

test('gate verdict: allowlist entries need the right scope and an unexpired date', () => {
	const entries = [
		{ kind: 'scene', name: 'f0:p35@0.75', scope: 'firefox-darwin', reason: 'known since 4.10', expires: '2026-12-31' },
		{ kind: 'check', name: 'checkRealTranslations', scope: 'firefox-darwin', reason: 'same scene', expires: '2026-11-01' },
		{ kind: 'check', name: 'checkGone', scope: 'firefox-darwin', reason: 'fixed', expires: '2026-12-31' },
		{ kind: 'scene', name: 'f0:p35@0.75', scope: 'chromium-linux', reason: 'other engine', expires: '2027-01-01' }
	];
	const v = gateVerdict(report(), { ...base, enforceFloors: true, enforceSuite: true, allowlist: entries });
	assert.deepEqual(v.failures, ['allowlist entry for check checkRealTranslations expired on 2026-11-01 (same scene)']);
	assert.ok(v.notes.some((n: string) => /allowed scene f0:p35@0\.75 until 2026-12-31/.test(n)));
	assert.ok(v.notes.some((n: string) => /checkGone matched nothing/.test(n)), 'stale entries are reported');
});

test('gate verdict: duplicate scene names, missing pixels and phases fail', () => {
	const dup = report({
		matrix: { committed: 421, rows: [{ scene: 'p40@1', minimum: 1, committed: 1, fail: false }, { scene: 'p40@1', minimum: 1, committed: 1, fail: false }] }
	});
	assert.match(gateVerdict(dup, base).failures.join(), /duplicate scene names: p40@1/);
	assert.match(gateVerdict(report({ pixels: { clippedPixels: 2, phaseEffective: 21, pagesRendered: 21 } }), base).failures.join(), /clipped pixels 2 > 0/);
	assert.match(
		gateVerdict(report({ pixels: { clippedPixels: 0, phaseEffective: 3, pagesRendered: 21 } }), base).failures.join(),
		/phases moved the raster on 3 of 21/
	);
	assert.match(gateVerdict(report({ matrix: { committed: 400, rows: [] } }), base).failures.join(), /committed 400 < 417/);
});
