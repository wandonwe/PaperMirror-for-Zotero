import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReaderSession } from '../../src/reader/readerSession';
import { TranslationManager } from '../../src/translation/translationManager';

// Audit 5.1.0 #4: `placementView.archivePage` returned the prototype method
// unbound, so reportPlacement threw "this is undefined" after every layout.
// Every method a view hands out must already be bound to the instance.
function checkViews(proto: object, views: string[]): string[] {
	const problems: string[] = [];
	const instance = Object.create(proto) as Record<string, unknown>;
	for (const name of views) {
		const view = instance[name] as Record<string, unknown>;
		assert.ok(view, `${name} exists`);
		for (const key of Object.keys(view)) {
			const fromProto = (proto as Record<string, unknown>)[key];
			if (typeof fromProto !== 'function') continue;
			let value: unknown;
			try { value = view[key]; } catch { continue; }
			if (value === fromProto) problems.push(`${name}.${key} is not bound`);
		}
	}
	return problems;
}

test('every method a split-out module gets through a view is bound to the instance', () => {
	assert.deepEqual(checkViews(ReaderSession.prototype, ['exportView', 'notesView', 'pdfExportView', 'placementView', 'explanationsView']), []);
	assert.deepEqual(checkViews(TranslationManager.prototype, ['diagnosticsView', 'retranslationView', 'planningView']), []);
});

test('reportPlacement can archive the page through the view', () => {
	const session = Object.create(ReaderSession.prototype) as Record<string, any>;
	let archived: unknown = null;
	session.pageArchive = { put: (...args: unknown[]) => { archived = args; } };
	session.manager = { exportPageDiagnostics: () => ({}) };
	session.abandonedBlocks = new Map();
	const view = session.placementView;
	view.archivePage({ pageIndex: 0, blocks: [], translations: new Map() }, false);
	assert.ok(archived, 'archivePage ran with the session as `this`');
});
