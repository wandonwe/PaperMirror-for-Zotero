/**
 * TRACE 6.0 (iOS M0.5): the ink guard in WebKit. Numbers measured in WebKit
 * 27.2 on macOS (scripts/ink-probe.mjs, PingFang SC at 8 px): the DOM text box
 * is the font's unrounded box, 11.2 px (1.4 em), with the baseline 2.72 px
 * above its bottom; the canvas font box is rounded to 8 + 3 px. The guard used
 * the rounded descent, placing the baseline 0.28 px too high: it let a cut
 * descender through and rejected a glyph whose top fits.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextInkGuard, unroundedFontBox } from '../../src/ui/textInkBounds';

const SIZE = 8, REF = 256;
// Canvas at 256 px: PingFang SC ascent 271, descent 87 (1.0586 / 0.3398 em).
const REF_ASCENT = 271, REF_DESCENT = 87;
const RECT_H = 11.2, BASELINE = RECT_H - REF_DESCENT * SIZE / REF; // 8.48125

function webkitGuard(clip: { top: number; bottom: number }, ink: { ascent: number; descent: number }) {
	const text = { textContent: '后', parentElement: {} };
	let consumed = false;
	const ctx = {
		font: '',
		textBaseline: '',
		measureText: () => {
			const ref = ctx.font.includes(`${REF}px`);
			return ref
				? {
					fontBoundingBoxAscent: REF_ASCENT,
					fontBoundingBoxDescent: REF_DESCENT,
					actualBoundingBoxAscent: ink.ascent * REF / SIZE,
					actualBoundingBoxDescent: ink.descent * REF / SIZE,
					width: REF
				}
				// Rounded to whole pixels, as WebKit's canvas reports them.
				: {
					fontBoundingBoxAscent: 8,
					fontBoundingBoxDescent: 3,
					actualBoundingBoxAscent: ink.ascent,
					actualBoundingBoxDescent: ink.descent,
					width: SIZE
				};
		}
	};
	const doc = {
		createElementNS: () => ({ getContext: () => ctx }),
		createTreeWalker: () => ({ nextNode: () => (consumed ? null : ((consumed = true), text)) }),
		createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [{ top: 0, bottom: RECT_H, left: 0, right: SIZE, width: SIZE }] }),
		defaultView: {
			devicePixelRatio: 3,
			getComputedStyle: () => ({ fontStyle: 'normal', fontWeight: '400', fontSize: `${SIZE}px`, fontFamily: 'PingFang SC' })
		}
	};
	const node = {
		getBoundingClientRect: () => ({ top: clip.top, bottom: clip.bottom, left: 0, right: 40, width: 40, height: clip.bottom - clip.top }),
		getAttribute: () => null,
		closest: () => null
	};
	return createTextInkGuard(doc as unknown as Document)(node as unknown as HTMLElement);
}

test('unroundedFontBox: only a layout box equal to the unrounded font box is taken', () => {
	const unit = SIZE / REF;
	assert.deepEqual(unroundedFontBox(REF_ASCENT * unit, REF_DESCENT * unit, RECT_H, unit), { ascent: REF_ASCENT * unit, descent: REF_DESCENT * unit });
	// Gecko rounds ascent and descent on their own: 9 + 3 = 12 px for the same font.
	assert.equal(unroundedFontBox(REF_ASCENT * unit, REF_DESCENT * unit, 12, unit), undefined);
	assert.equal(unroundedFontBox(NaN, 1, 11, unit), undefined);
});

test('WebKit: a descender below the clip is caught (the rounded descent let it through)', () => {
	// Ink bottom at the true baseline + 1 px = 9.48; the old guard put it at 9.2.
	assert.equal(webkitGuard({ top: -1, bottom: BASELINE + 1 - 0.15 }, { ascent: 7.5, descent: 1 }), false);
	assert.equal(webkitGuard({ top: -1, bottom: BASELINE + 1 + 0.5 }, { ascent: 7.5, descent: 1 }), true);
});

test('WebKit: a glyph whose top fits is not rejected (the rounded descent raised it)', () => {
	// Ink top at the true baseline - 7.5 = 0.98; the old guard put it at 0.70.
	assert.equal(webkitGuard({ top: BASELINE - 7.5 - 0.15, bottom: 20 }, { ascent: 7.5, descent: 1 }), true);
	assert.equal(webkitGuard({ top: BASELINE - 7.5 + 0.2, bottom: 20 }, { ascent: 7.5, descent: 1 }), false);
});
