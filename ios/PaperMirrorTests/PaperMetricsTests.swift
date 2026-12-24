// iOS polish: DOIs read from a page, OpenAlex's answers, the notes kept per journal, the model list, several services.
import XCTest
@testable import PaperMirror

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
        let work = Data(#"{"title":"A Study","publication_year":2023,"cited_by_count":45,"fwci":2.5,"is_retracted":false,"open_access":{"is_oa":true},"primary_location":{"source":{"id":"https://openalex.org/S123","display_name":"Radiology"}}}"#.utf8)
        var m = try XCTUnwrap(OpenAlex.work(work, doi: "10.1/x"))
        XCTAssertEqual(m.sourceID, "S123")
        OpenAlex.addSource(Data(#"{"summary_stats":{"2yr_mean_citedness":8.31,"h_index":320}}"#.utf8), to: &m)
        XCTAssertEqual(m.journalMean ?? 0, 8.31, accuracy: 0.001)
        XCTAssertEqual(m.journalH, 320)
        XCTAssertEqual(PaperMetrics(m.dict)?.dict as NSDictionary?, m.dict as NSDictionary)
        XCTAssertTrue(m.line(note: JournalNote(impactFactor: "12.1", quartile: "Q1")).hasSuffix("IF 12.1 · Q1 · 2023 · Radiology"))
        XCTAssertTrue(m.line(note: nil).hasSuffix(" · 2023 · Radiology"))
        // A record without a journal or numbers is still a record.
        XCTAssertNil(try XCTUnwrap(OpenAlex.work(Data(#"{"title":null,"primary_location":null,"fwci":null}"#.utf8), doi: "10.1/x")).journal)
        XCTAssertEqual(OpenAlex.workURL(doi: "10.1016/S0140-6736(20)30183-5")?.path, "/works/doi:10.1016/S0140-6736(20)30183-5")
        XCTAssertNil(OpenAlex.sourceURL(id: "S1/../x"))
    }

    func testAnotherPapersRecordIsNoticed() {
        XCTAssertTrue(PaperDetailsSheet.differs("Preliminary study on immediate postoperative images", "Deep learning for retinal vessel segmentation"))
        XCTAssertFalse(PaperDetailsSheet.differs("Why Most Published Research Findings Are False", "Why most published research findings are false."))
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
