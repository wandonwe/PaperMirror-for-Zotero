/**
 * TRACE 6.0 (iOS M5a): the app structures pages with the refiners the plugin
 * runs by default (table-spill, rotated-table); the `refiners` preference
 * overrides them in both.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPlatform, type Platform } from '../../src/platform';
import { structureOptions } from '../../src/web/structureOptions';
import { DEFAULT_REFINERS } from '../../src/reader/refine/builtin';

function prefs(values: Record<string, unknown>): Platform {
	const map = new Map(Object.entries(values).map(([k, v]) => [`bilingualReader.${k}`, v]));
	return {
		id: 'test',
		prefs: { get: (k: string) => map.get(k), set: () => {}, clear: () => {}, observe: () => Symbol('o'), unobserve: () => {} },
		log: { error: () => {}, debug: () => {} }
	} as unknown as Platform;
}

test('by default the app runs the plugin refiners: table-spill and rotated-table, mode on', () => {
	setPlatform(prefs({}));
	try {
		const o = structureOptions();
		assert.deepEqual(o.enabled, ['table-spill', 'rotated-table']);
		assert.deepEqual(o.enabled, [...DEFAULT_REFINERS]);
		assert.equal(o.refine, 'on');
	}
	finally {
		setPlatform(null);
	}
});

test('the refiners preference overrides them, as in the plugin: empty turns them off, unknown ids are dropped', () => {
	setPlatform(prefs({ refiners: '' }));
	try {
		assert.equal(structureOptions().refine, 'off');
	}
	finally {
		setPlatform(null);
	}
	setPlatform(prefs({ refiners: 'rotated-table, nonsense' }));
	try {
		const o = structureOptions();
		assert.deepEqual(o.enabled, ['rotated-table']);
		assert.equal(o.refine, 'on');
	}
	finally {
		setPlatform(null);
	}
});

test('M5b: translate references follows the plugin preference ; 0.2: off unless asked for (the plugin: on)', () => {
	setPlatform(prefs({}));
	try {
		assert.equal(structureOptions().includeReferences, false);
	}
	finally {
		setPlatform(null);
	}
	setPlatform(prefs({ translateReferences: true }));
	try {
		assert.equal(structureOptions().includeReferences, true);
	}
	finally {
		setPlatform(null);
	}
});
