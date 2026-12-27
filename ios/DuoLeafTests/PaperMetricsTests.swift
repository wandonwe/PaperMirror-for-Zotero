// iOS polish: DOIs read from a page, OpenAlex's answers, the notes kept per journal, the model list, several services.
import XCTest
@testable import DuoLeaf

@MainActor
final class PaperMetricsTests: XCTestCase {
    func testFindsThePapersOwnDOI() {
        XCTAssertEqual(DOIFinder.find(in: "Radiology 2023; 306:e220 • https://doi.org/10.1148/radiol.220123 • Content code"), "10.1148/radiol.220123")
        XCTAssertEqual(DOIFinder.find(in: "cites 10.1000/other.1 here. DOI: 10.1002/mp.70254."), "10.1002/mp.70254")
        XCTAssertEqual(DOIFinder.find(in: "(doi:10.1016/S0140-6736(20)30183-5)"), "10.1016/S0140-6736(20)30183-5")
        XCTAssertEqual(DOIFinder.find(in: "arXiv:1706.03762v7 [cs.CL]"), "10.48550/arXiv.1706.03762")
        XCTAssertNil(DOIFinder.find(in: "version 10.2 of the tool"))
        XCTAssertEqual(DOIFinder.clean(" https://doi.org/10.1002/mp.70254 "), "10.1002/mp.70254")
        XCTAssertNil(DOIFinder.clean("hello"))
    }

    func testReadsOpenAlex() throws {
        let work = Data(#"{"title":"A Study","publication_year":2023,"cited_by_count":45,"fwci":2.5,"is_retracted":false,"open_access":{"is_oa":true},"primary_location":{"source":{"id":"https://openalex.org/S123","display_name":"Radiology"}},"authorships":[{"author":{"display_name":"Li Chen"}},{"author":{"display_name":"Ann Lee"}},{"author":{"display_name":"Bo Xu"}}]}"#.utf8)
        var m = try XCTUnwrap(OpenAlex.work(work, doi: "10.1/x"))
        XCTAssertEqual(m.sourceID, "S123")
        OpenAlex.addSource(Data(#"{"summary_stats":{"2yr_mean_citedness":8.31,"h_index":320}}"#.utf8), to: &m)
        XCTAssertEqual(m.journalMean ?? 0, 8.31, accuracy: 0.001)
        XCTAssertEqual(m.journalH, 320)
        XCTAssertEqual(PaperMetrics(m.dict)?.dict as NSDictionary?, m.dict as NSDictionary)
        XCTAssertEqual(m.authors, ["Li Chen", "Ann Lee"])
        XCTAssertEqual(m.authorCount, 3)
        XCTAssertTrue(try XCTUnwrap(m.byline).hasPrefix("Li Chen"))
        let numbers = try XCTUnwrap(m.numbers(note: JournalNote(impactFactor: "12.1", quartile: "Q1")))
        XCTAssertTrue(numbers.hasPrefix("2023 · "))
        XCTAssertTrue(numbers.contains("45"))
        XCTAssertTrue(numbers.hasSuffix("IF 12.1"))
        XCTAssertEqual(PaperMeta(authors: "Li Chen", journal: "Radiology", numbers: "2023").line, "Li Chen · Radiology · 2023")
        m.authorCount = 2
        XCTAssertEqual(m.byline, "Li Chen, Ann Lee")
        XCTAssertEqual(m.shortByline, "Chen, Lee")
        m.authors = ["陈力"]
        m.authorCount = 1
        XCTAssertEqual(m.shortByline, "陈力")
        XCTAssertNil(PaperMetrics(doi: "10.1/x").numbers(note: nil))
        // A record without a journal or numbers is still a record.
        XCTAssertNil(try XCTUnwrap(OpenAlex.work(Data(#"{"title":null,"primary_location":null,"fwci":null}"#.utf8), doi: "10.1/x")).journal)
        XCTAssertEqual(OpenAlex.workURL(doi: "10.1016/S0140-6736(20)30183-5")?.path, "/works/doi:10.1016/S0140-6736(20)30183-5")
        XCTAssertNil(OpenAlex.sourceURL(id: "S1/../x"))
    }

    func testAnotherPapersRecordIsNoticed() {
        func match(_ paper: String?, _ record: String?) -> RecordMatch {
            var m = PaperMetrics(doi: "10.1/x")
            m.title = record
            return RecordMatch(m, title: paper)
        }
        XCTAssertEqual(match("Preliminary study on immediate postoperative images", "Deep learning for retinal vessel segmentation"), .other)
        XCTAssertEqual(match("Why Most Published Research Findings Are False", "Why most published research findings are false."), .same)
        // Chinese titles have no spaces to compare words by.
        XCTAssertEqual(match("冠状动脉成像与临床应用研究", "深度学习在视网膜血管分割中的进展"), .other)
        XCTAssertEqual(match("冠状动脉成像与临床应用研究", "冠状动脉成像与临床应用研究"), .same)
        XCTAssertEqual(match(nil, "A Study"), .unsure)
        XCTAssertEqual(match("A Study", nil), .unsure)
    }

    // iOS audit 2026-12-24: another paper's retraction was shown on this one.
    func testNothingIsSaidOfThePaperBeforeItsRecordIsChecked() throws {
        let name = "match-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let paper = folder.appendingPathComponent("a.pdf")
        try Data("%PDF-1.4".utf8).write(to: paper)
        var m = PaperMetrics(doi: "10.1/Ref")
        m.title = "Deep learning for retinal vessel segmentation"
        m.citations = 45
        m.retracted = true
        var info = PaperInfo()
        info.title = "Preliminary study on immediate postoperative images"
        info.metrics = m
        defaults.set(["a.pdf": info.dict], forKey: DocumentStore.infoKey)
        let store = DocumentStore(folder: folder, arguments: [], defaults: defaults)
        let url = try XCTUnwrap(store.documents.first)
        XCTAssertNil(store.info(for: url).verified)
        XCTAssertNil(store.metaLine(for: url).numbers)
        XCTAssertFalse(store.metaLine(for: url).retracted)
        store.confirmRecord(url)
        XCTAssertEqual(store.info(for: url).verified?.retracted, true)
        XCTAssertTrue(try XCTUnwrap(store.metaLine(for: url).numbers).contains("45"))
        XCTAssertTrue(store.metaLine(for: url).retracted)
        store.dropRecord(url)
        XCTAssertNil(store.metaLine(for: url).numbers)
        XCTAssertNotNil(store.metaLine(for: url).text)
        XCTAssertEqual(DocumentStore(folder: folder, arguments: [], defaults: defaults).info(for: url).notThese, ["10.1/ref"])
    }

    func testATitleAtTheHeadOfThePageIsThePapers() {
        let page = "Radiology 2023\nDeep Learning for Retinal Ves-\nsel Segmentation\nA. Author" + String(repeating: " text", count: 600) + " Another Paper Cited At The Foot Of The Page"
        XCTAssertTrue(RecordMatch.isPrinted("Deep learning for retinal vessel segmentation", onFirstPage: page))
        XCTAssertFalse(RecordMatch.isPrinted("Another paper cited at the foot of the page", onFirstPage: page))
        XCTAssertFalse(RecordMatch.isPrinted("Radiology", onFirstPage: page), "too short to tell")
    }

    func testJournalNotesAndTheAutomaticList() throws {
        let name = "metrics-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data("%PDF-1.4".utf8).write(to: folder.appendingPathComponent("a.pdf"))
        let store = DocumentStore(folder: folder, arguments: [], defaults: defaults)
        XCTAssertEqual(store.papersToLookUp().count, 1)
        store.setJournalNote("Radiology", JournalNote(impactFactor: " 12.1 ", quartile: "Q1"))
        XCTAssertEqual(store.journalNote("RADIOLOGY"), JournalNote(impactFactor: "12.1", quartile: "Q1"))
        store.setJournalNote("Radiology", JournalNote())
        XCTAssertNil(store.journalNote("Radiology"))
    }

    func testModelListComesWithTheApp() throws {
        for id in ["openai", "anthropic", "gemini", "deepseek", "qwen", "moonshot", "zhipu", "ollama"] {
            let p = try XCTUnwrap(ModelCatalog.all[id], id)
            XCTAssertTrue(p.models.contains { $0.id == p.default }, id)
            XCTAssertTrue(p.models.allSatisfy { ModelCatalog.groups.contains($0.group) }, id)
        }
    }

    func testSeveralServicesAreKeptWhenSwitchedOff() throws {
        let name = "engines-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let s = TranslationSettings(defaults: defaults, keychain: Keychain(service: name))
        let before = SettingsSnapshot(s)
        s.parallelProviders = ["deepseek", "gemini"]
        XCTAssertEqual(before, SettingsSnapshot(s)) // off: the reader has nothing to reload for
        s.parallelEnabled = true
        XCTAssertNotEqual(before, SettingsSnapshot(s))
        XCTAssertEqual(s.parallelProviders, ["deepseek", "gemini"])
    }
}
