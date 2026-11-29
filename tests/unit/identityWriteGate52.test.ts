import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IdentityWriteGate } from '../../src/reader/identityWriteGate';

test('a settings-window change stops saving until the restart (5.2, 审核 D-01)', () => {
	const gate = new IdentityWriteGate();
	assert.equal(gate.writesAllowed, true);
	gate.prefChanged(true); // menu path: already quiesced
	assert.equal(gate.writesAllowed, true);
	gate.prefChanged(false); // settings window: pref first, restart 400 ms later
	assert.equal(gate.writesAllowed, false, 'a page finishing now was made under the old settings');
	gate.restarted();
	assert.equal(gate.writesAllowed, true);
});
