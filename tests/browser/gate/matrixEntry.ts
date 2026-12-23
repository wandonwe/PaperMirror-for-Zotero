import { runMatrix } from './matrix';
import { createTextInkGuard } from '../../../src/ui/textInkBounds';

// TRACE 6.0 (iOS M0.5): the gate asks the guard about clipped blocks (--ink-diag).
(window as unknown as { __pmInkGuard: typeof createTextInkGuard }).__pmInkGuard = createTextInkGuard;
const result = document.createElement('pre');
result.id = 'result';
result.style.display = 'none';
document.body.append(result);
void runMatrix().then(r => {
	result.textContent = JSON.stringify(r);
	result.setAttribute('data-pass', 'true');
}, e => {
	result.textContent = String(e);
	result.setAttribute('data-pass', 'false');
});
