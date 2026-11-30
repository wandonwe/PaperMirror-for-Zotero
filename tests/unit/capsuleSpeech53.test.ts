/**
 * 5.3: the status capsule speaks to screen readers — progress and results
 * politely, failures assertively — without flooding them with count updates.
 * Before: no role, no live region; the ring button was read as "42%".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusCapsule, type OverlayProgress } from '../../src/ui/statusCapsule';
import { getString } from '../../src/utils/l10n';

class FakeEl {
	attrs: Record<string, string> = {};
	children: FakeEl[] = [];
	parentElement: FakeEl | null = null;
	textContent = '';
	title = '';
	className = '';
	type = '';
	style: Record<string, string> = {};
	onclick: unknown = null;
	constructor(readonly tagName: string) {}
	setAttribute(k: string, v: string): void {
		this.attrs[k] = v;
		if (k === 'class') this.className = v;
	}
	getAttribute(k: string): string | null {
		return this.attrs[k] ?? null;
	}
	removeAttribute(k: string): void {
		delete this.attrs[k];
	}
	appendChild(c: FakeEl): FakeEl {
		c.parentElement = this;
		this.children.push(c);
		return c;
	}
	remove(): void {
		if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this);
		this.parentElement = null;
	}
	addEventListener(): void {}
	querySelector(sel: string): FakeEl | null {
		const cls = sel.replace(/^\./, '');
		for (const c of this.children) {
			if (c.className.split(/\s+/).includes(cls)) return c;
			const deep = c.querySelector(sel);
			if (deep) return deep;
		}
		return null;
	}
}

const doc = { createElement: (t: string) => new FakeEl(t), createElementNS: (_: string, t: string) => new FakeEl(t) };

function capsule() {
	const container = new FakeEl('div');
	const c = new StatusCapsule(() => ({ doc: doc as unknown as Document, container: container as unknown as HTMLElement }));
	const el = () => container.children[0]!;
	return { c, status: () => el().querySelector('.pm-sr-status')!, alert: () => el().querySelector('.pm-sr-alert')!, el };
}

const base: OverlayProgress = { phase: 'translating', currentPage: 3, totalPages: 10, segTotal: 12, segTranslated: 2, segPlaced: 0, kept: 0 };

test('the capsule has polite and assertive live regions, a named ring button and a hidden decorative ring', () => {
	const { c, status, alert, el } = capsule();
	c.setProgress(base);
	assert.equal(status().attrs.role, 'status');
	assert.equal(status().attrs['aria-live'], 'polite');
	assert.equal(alert().attrs.role, 'alert');
	assert.equal(alert().attrs['aria-live'], 'assertive');
	assert.ok(status().className.includes('pm-sr-only'), 'visually hidden');
	assert.equal(el().querySelector('.pm-ring-progress')!.attrs['aria-hidden'], 'true');
	assert.equal(el().querySelector('.pm-ring-refresh')!.attrs['aria-label'], getString('papermirror-capsule-retranslate-page'));
	assert.equal(el().querySelector('.pm-ring-label')!.attrs['aria-hidden'], 'true', 'the "42%" text is not the button name');
	assert.equal(el().querySelector('.pm-action')!.attrs['aria-label'], getString('papermirror-capsule-stop'), '"■" is announced as Stop');
});

test('progress is announced on stage and page changes, not on every count update', () => {
	const { c, status } = capsule();
	c.setProgress(base);
	const first = status().textContent;
	assert.equal(first, getString('papermirror-capsule-translating', { pos: getString('papermirror-capsule-page-pos', { page: 3, total: 10 }) }));
	status().textContent = ''; // a reader consumed it
	c.setProgress({ ...base, segTranslated: 5 });
	c.setProgress({ ...base, segTranslated: 9 });
	assert.equal(status().textContent, '', 'count updates are not spoken');
	c.setProgress({ ...base, stalled: true, provider: 'DeepSeek' });
	assert.match(status().textContent, /DeepSeek/, 'the slow-service notice is spoken');
	c.setProgress({ ...base, currentPage: 4 });
	assert.match(status().textContent, /4/, 'a new page is spoken');
	c.setProgress({ ...base, currentPage: 4, phase: 'partial', segPlaced: 10, kept: 2 });
	assert.ok(status().textContent.startsWith(getString('papermirror-capsule-kept', { page: 4, kept: 2 })), 'the outcome with its detail');
});

test('a failure is announced assertively, and again after the capsule was dismissed', () => {
	const { c, status, alert } = capsule();
	c.setProgress(base);
	c.setProgress({ ...base, phase: 'failed', message: 'DeepSeek is not responding.' });
	assert.equal(alert().textContent, 'DeepSeek is not responding.');
	assert.equal(status().textContent, '', 'not twice');
	alert().textContent = '';
	c.setProgress({ ...base, phase: 'failed', message: 'DeepSeek is not responding.' });
	assert.equal(alert().textContent, '', 'unchanged state is not repeated');
	c.hide();
	c.setProgress({ ...base, phase: 'failed', message: 'DeepSeek is not responding.' });
	assert.equal(alert().textContent, 'DeepSeek is not responding.', 'a new occurrence is spoken');
});

test('the resting ring says nothing', () => {
	const { c, status, alert } = capsule();
	c.setProgress({ ...base, phase: 'idle', segTranslated: 1 });
	assert.equal(status().textContent, '');
	assert.equal(alert().textContent, '');
});
