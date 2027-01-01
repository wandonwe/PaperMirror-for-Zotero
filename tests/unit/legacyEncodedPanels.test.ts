import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from '../fixtures/regression/blankstein2009-encoded-panels.json';
import { PDFDocument, PDFName } from 'pdf-lib';
import { legacyFontEncodings, decodeLegacyText } from 'trace-pdf/pdf/legacyTextEncoding';
import { extractInlineDefinitions } from 'trace-pdf/structure/abbreviationTable';
import { textContentItemRect } from '../../src/reader/zoteroReaderAdapter';
import { looksTranslated, translationRejectReason } from 'trace-pdf/translate/translationManager';
function page(n: number) {
	const f = fixture.pages.find(p => p.page === n)!;
	const fonts = f.fonts as unknown as Record<string, { name: string; differences: Record<number, string> }>;
	const items = f.items.map(i => ({
		text: decodeLegacyText(i.str, fonts[i.fontName]!.name, fonts[i.fontName]!.differences),
		...textContentItemRect(i.transform, i.width)!
	}));
	return { ...f, items };
}
test('invalid character outputs cannot be accepted or restored as valid translations', () => {
	for (const bad of ['狭窄程度\x01 50%', '狭窄程度�50%']) {
		assert.equal(looksTranslated('stenosis ≥50%', bad, 'zh-CN'), false);
		assert.equal(translationRejectReason('stenosis ≥50%', bad, 'zh-CN'), 'invalid-character');
	}
	assert.equal(looksTranslated('stenosis ≥50%', '狭窄程度≥50%', 'zh-CN'), true);
});
test('font encoding fallback reads the PDF resource dictionary once per document', async () => {
	const pdf = await PDFDocument.create(), p = pdf.addPage();
	const font = pdf.context.register(
		pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'ABCDEF+MathematicalPi-One', Encoding: { Differences: [1, 'H11350', 'H9262', 'H11349'] } })
	);
	p.node.set(PDFName.of('Resources'), pdf.context.obj({ Font: { F1: font } }));
	const data = await pdf.save();
	let reads = 0;
	const doc = {
		getData: async () => {
			reads++;
			return data;
		}
	};
	const [a, b] = await Promise.all([legacyFontEncodings(doc, 0), legacyFontEncodings(doc, 0)]);
	assert.equal(reads, 1);
	assert.deepEqual(a, b);
	assert.equal(decodeLegacyText('\x01 50%', 'ABCDEF+MathematicalPi-One', a.get('ABCDEF+MathematicalPi-One')!), '≥ 50%');
});

test('production text-content adapter decodes foreign-realm PDF bytes with empty font metadata and an unavailable font', async () => {
	const { runInNewContext } = await import('node:vm');
	const { getTextContentItems } = await import('../../src/reader/zoteroReaderAdapter');
	const pdf = await PDFDocument.create(), p = pdf.addPage();
	const font = pdf.context.register(
		pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'ABCDEF+MathematicalPi-Four', Encoding: { Differences: [1, 'H11549'] } })
	);
	p.node.set(PDFName.of('Resources'), pdf.context.obj({ Font: { F1: font } }));
	const bytes = await pdf.save();
	const foreign = runInNewContext('Uint8Array.from(bytes)', { bytes: Array.from(bytes) });
	const raw = [
		{ str: 'Unavailable', fontName: 'missing', width: 30, transform: [8, 0, 0, 8, 10, 100] },
		{ str: '\x01', fontName: 'encoded', width: 8, transform: [8, 0, 0, 8, 50, 100] }
	];
	const doc = {
		getData: async () => foreign,
		getPage: async () => ({
			view: [0, 0, 612, 792],
			getTextContent: async () => ({ items: raw }),
			getOperatorList: async () => ({}),
			commonObjs: {
				get: (id: string) => {
					if (id === 'missing') throw Error('font unresolved');
					return { name: 'ABCDEF+MathematicalPi-Four', differences: [] };
				}
			}
		})
	};
	const reader = { _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument: doc } } } } };
	const result = await getTextContentItems(reader as never, 0);
	assert.equal(result?.items[1]?.text, '=');
});

test('PDF font binding can resolve asynchronously after the operator list', async () => {
	const { resolvedPdfFont } = await import('trace-pdf/pdf/legacyTextEncoding');
	const font = { name: 'MathematicalPi-Four' };
	const objects = {
		get: (_id: string, callback?: (f: unknown) => void) => {
			if (!callback) throw Error('not resolved');
			setTimeout(() => callback(font), 5);
		}
	};
	assert.equal(await resolvedPdfFont(objects, 'f'), font);
});
test('aligned glossary rows survive an undecoded repeated legacy separator', () => {
	const p = page(2), raw = p.items.map(i => ({ ...i, text: i.text === '=' ? '\x01' : i.text }));
	const result = extractInlineDefinitions(raw, 1, p.width, p.height);
	assert.equal(result.cells.length, 11);
	assert.ok(result.cells.filter(b => b.tableId).every(b => /^[A-Z]+ = /.test(b.sourceText)));
	assert.ok(result.cells.every(b => !b.sourceText.includes('\x01')));
	assert.equal(extractInlineDefinitions(raw.filter(i => i.text !== 'Abbreviations'), 1, p.width, p.height).cells.length, 0);
});
