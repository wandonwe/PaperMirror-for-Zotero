/**
 * TRACE 6.0 (iOS M0.5, part 2): block edges on whole device pixels, asked for
 * by the iOS stylesheet only (src/ui/deviceSnap.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deviceSnapRatio, SNAP_PROPERTY, snapBoxInward } from '../../src/ui/deviceSnap';

test('edges move inward to whole device pixels; a box never grows', () => {
	// A reference entry at x 102.3, 133.52 wide, at dpr 2 (gate, WebKit).
	const box = { left: 102.3, top: 10, width: 133.52, height: 33 };
	const snapped = snapBoxInward(box, 2);
	assert.equal(snapped.left, 102.5);
	assert.equal(snapped.left + snapped.width, 235.5);
	assert.equal(snapped.top, 10);
	assert.equal(snapped.height, 33);
	for (const ratio of [1, 2, 3]) {
		for (const left of [0, 0.1, 0.25, 0.5, 0.75, 1 / 3, 2 / 3, 50.875]) {
			const b = { left, top: 0, width: 40.37, height: 9 };
			const s = snapBoxInward(b, ratio);
			assert.ok(s.left >= b.left - 1e-9 && s.left + s.width <= b.left + b.width + 1e-9, 'inside the original box');
			assert.ok(b.width - s.width < 2 / ratio + 1e-9, 'loses less than one device pixel a side');
			assert.ok(Math.abs(s.left * ratio - Math.round(s.left * ratio)) < 1e-6, 'left on the grid');
			assert.ok(Math.abs((s.left + s.width) * ratio - Math.round((s.left + s.width) * ratio)) < 1e-6, 'right on the grid');
		}
	}
	// Already on the grid: unchanged. Narrower than a device pixel: unchanged.
	assert.deepEqual(snapBoxInward({ left: 10.5, top: 0, width: 20, height: 5 }, 2), { left: 10.5, top: 0, width: 20, height: 5 });
	assert.deepEqual(snapBoxInward({ left: 10.1, top: 0, width: 0.2, height: 5 }, 2), { left: 10.1, top: 0, width: 0.2, height: 5 });
	assert.deepEqual(snapBoxInward({ left: 10.1, top: 0, width: 20, height: 5 }, 0), { left: 10.1, top: 0, width: 20, height: 5 }, 'off: unchanged');
});

const docWith = (property: string | undefined, devicePixelRatio = 2) =>
	({
		documentElement: {},
		defaultView: {
			devicePixelRatio,
			getComputedStyle: () => ({ getPropertyValue: (p: string) => (p === SNAP_PROPERTY && property !== undefined ? property : '') })
		}
	}) as unknown as Document;

test('only a page that asks for it snaps: the iOS stylesheet does, Zotero does not', () => {
	assert.equal(deviceSnapRatio(docWith(' 1')), 2);
	assert.equal(deviceSnapRatio(docWith('1', 3)), 3);
	assert.equal(deviceSnapRatio(docWith(undefined)), 0, 'Zotero: no property, layout unchanged');
	assert.equal(deviceSnapRatio(docWith('0')), 0);
	assert.equal(deviceSnapRatio({ documentElement: {}, defaultView: null } as unknown as Document), 0);
	const ios = readFileSync(resolve('src/web/ios.css'), 'utf8');
	assert.match(ios, new RegExp(`:root\\s*\\{[^}]*${SNAP_PROPERTY}:\\s*1`), 'ios.css asks for it');
	const zotero = readFileSync(resolve('src/ui/styles/translationPane.css'), 'utf8');
	assert.ok(!zotero.includes(SNAP_PROPERTY), 'the Zotero stylesheet does not');
});

test('snapped layout: the side check counts the faint fringe Firefox tolerates', async () => {
	const { horizontalInkOverflow, paintedSideOverhang, SIDE_INK_ALPHA, SNAPPED_SIDE_INK_ALPHA, SIDE_OVERHANG_TOLERANCE_DEVICE_PX } = await import(
		'../../src/ui/textInkBounds'
	);
	// A line-start glyph whose ink reaches 0.1 device px left of a box on the grid (dpr 3).
	const r = 3, clipLeft = 100, inkLeft = clipLeft - 0.1 / r;
	assert.equal(horizontalInkOverflow(inkLeft, 120, clipLeft, 200, r).left, 0, 'Firefox values: within the 0.125 tolerance');
	assert.ok(horizontalInkOverflow(inkLeft, 120, clipLeft, 200, r, 0.05).left > 0, 'snapped: ink outside counts beyond layout rounding');
	assert.equal(horizontalInkOverflow(clipLeft - 0.015 / r, 120, clipLeft, 200, r, 0.05).left, 0, 'layout rounding (0.015 device px) does not');
	assert.equal(SIDE_OVERHANG_TOLERANCE_DEVICE_PX, 0.125);
	// A column a third covered (alpha 85) left of the origin: below half, above a quarter.
	const width = 6, height = 1, origin = 2, alpha = [0, 85, 255, 255, 255, 0];
	assert.equal(paintedSideOverhang(alpha, width, height, origin, 5, SIDE_INK_ALPHA).left, 0);
	assert.equal(paintedSideOverhang(alpha, width, height, origin, 5, SNAPPED_SIDE_INK_ALPHA).left, 1);
});

test('a snapped box gets one device pixel of room on the left, never past the page edge', async () => {
	const { withLeftGutter, GUTTER_ATTR, GUTTER_PROPERTY } = await import('../../src/ui/deviceSnap');
	const box = { left: 102.5, top: 10, width: 133, height: 33 };
	assert.deepEqual(withLeftGutter(box, 2), { left: 102, top: 10, width: 133.5, height: 33 }, 'right edge and height unchanged');
	const third = withLeftGutter({ left: 50, top: 0, width: 10, height: 5 }, 3)!;
	assert.ok(Math.abs(third.left - (50 - 1 / 3)) < 1e-9 && Math.abs(third.left + third.width - 60) < 1e-9);
	assert.equal(withLeftGutter({ left: 0.2, top: 0, width: 10, height: 5 }, 3), undefined, 'no room at the page edge');
	assert.equal(withLeftGutter(box, 0), undefined, 'not snapped: no gutter');
	// The padding that keeps the text in place is a stylesheet rule of ios.css only.
	const ios = readFileSync(resolve('src/web/ios.css'), 'utf8');
	assert.match(ios, new RegExp(`\\[${GUTTER_ATTR}\\][\\s\\S]*?\\{[^}]*box-sizing:\\s*border-box;[^}]*padding-left:\\s*var\\(${GUTTER_PROPERTY}`));
	assert.ok(!readFileSync(resolve('src/ui/styles/translationPane.css'), 'utf8').includes(GUTTER_ATTR));
});
