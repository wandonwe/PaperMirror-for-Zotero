/**
 * TRACE P2 (A7) · reference entries numbered "15: Author AB," (3098) are entry
 * starts like "15." and "[15]"; a colon after a number that is not followed
 * by a surname and initials is not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeReferencePage, startsReferenceEntry } from '../../src/reader/referenceDetect';

test('"15: Surname AB," starts an entry', () => {
	assert.ok(startsReferenceEntry('15: Jinzaki M, Tanimoto A, Mukai M, et al. Detection of renal cell carcinoma. 2007;67:1375-80.'));
	assert.ok(startsReferenceEntry('27: Ng QS, Goh V, Milner J, et al. Acute tumor vascular effects. Epub 2009 Aug 31.'));
	assert.ok(
		looksLikeReferencePage([
			'15: Jinzaki M, Tanimoto A. Radiology. 2007;67:1375-80.',
			'16: Smith AB, Jones C. Eur Radiol. 2008;18:22-9.',
			'17: Lee K, Park J. AJR. 2009;192:1-8.',
			'18: Chen W, Wu L. Invest Radiol. 2010;45:12-9.'
		])
	);
});

test('a colon after a number without a surname is not an entry', () => {
	for (const t of ['12: The CT coronary analysis workflow', '3: 45 PM', 'Step 2: Load the images']) assert.ok(!startsReferenceEntry(t), t);
});
