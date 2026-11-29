import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onActivate } from '../../src/utils/onActivate';

test('a XUL button press (command + click) runs the handler once (5.2 实机验收)', () => {
	const listeners = new Map<string, Array<() => void>>();
	const el = { addEventListener: (type: string, fn: () => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]) };
	const fire = (type: string): void => {
		for (const fn of listeners.get(type) ?? []) fn();
	};
	let calls = 0;
	const pending: Array<() => void> = [];
	onActivate(el as never, () => {
		calls++;
	}, fn => pending.push(fn));
	fire('command');
	fire('click'); // one press
	assert.equal(calls, 1, 'one press, one call (was 2: two stacked confirmations)');
	pending.splice(0).forEach(fn => fn()); // next task
	fire('click'); // a plain HTML button press
	assert.equal(calls, 2, 'the next press runs again');
	onActivate(null, () => {
		calls++;
	});
});
