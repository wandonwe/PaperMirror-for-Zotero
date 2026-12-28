/** The plugin's own surfaces in a real browser. Placement of translations is the engine's, and gated in its repository. */
import { checkControlAlignment } from '../controlAlignment';
import { checkExplanationSurface } from '../explanationSurface';
import { checkOverlayRotation } from '../overlayRotation';
import { checkScroll } from '../scrollSync';
import { checkToolbar } from '../toolbar';

const CHECKS: [string, () => unknown][] = [
	['toolbar', checkToolbar],
	['controlAlignment', checkControlAlignment],
	['explanationSurface', checkExplanationSurface],
	['overlayRotation', checkOverlayRotation],
	['scrollSync', checkScroll]
];

void (async () => {
	const rows: { n: string; ok: boolean; e?: string }[] = [];
	for (const [n, run] of CHECKS) {
		try {
			await run();
			rows.push({ n, ok: true });
		}
		catch (e) {
			rows.push({ n, ok: false, e: String(e).slice(0, 600) });
		}
	}
	const result = document.createElement('pre');
	result.id = 'result';
	result.textContent = JSON.stringify(rows);
	document.body.append(result);
	result.setAttribute('data-done', 'true');
})();
