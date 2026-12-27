// TRACE 6.0 (iOS Books-A): the shelf — covers at the page's own proportions,
// and what the line under a cover says.
import UIKit
import XCTest
@testable import DuoLeaf

final class ShelfTests: XCTestCase {
    private func image(_ w: CGFloat, _ h: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1 // whole pixels, as the page's own proportions
        return UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: format).image { _ in }
    }

    func testCoversKeepThePagesProportions() {
        XCTAssertEqual(BookCoverView.aspect(of: nil), 1.38, accuracy: 0.001) // A4-ish until loaded
        XCTAssertEqual(BookCoverView.aspect(of: image(1000, 1414)), 1.414, accuracy: 0.001) // A4
        XCTAssertEqual(BookCoverView.aspect(of: image(1000, 1294)), 1.294, accuracy: 0.001) // US Letter
        XCTAssertEqual(BookCoverView.aspect(of: image(160, 90)), 0.70, accuracy: 0.001) // a slide: kept from going flat
        XCTAssertEqual(BookCoverView.aspect(of: image(100, 300)), 1.48, accuracy: 0.001) // a strip: kept from going tall
    }

    func testReadingAndTranslationAreSaidApart() {
        var info = PaperInfo()
        info.pages = 9
        XCTAssertEqual(ReadingProgress(info), .unread)
        XCTAssertNil(TranslationProgress(info))
        // Translated through and not read yet: both are true.
        info.translated = Set(1 ... 9)
        XCTAssertEqual(ReadingProgress(info), .unread)
        XCTAssertEqual(TranslationProgress(info), .whole)
        info.opened = Date()
        info.lastPage = 5
        info.translated = Set(1 ... 8)
        XCTAssertEqual(ReadingProgress(info), .page(5, of: 9))
        XCTAssertEqual(TranslationProgress(info), .part(8, of: 9))
        info.lastPage = 12 // a stale page past the end
        XCTAssertEqual(ReadingProgress(info).fraction, 1)
        info.pages = 0
        XCTAssertEqual(ReadingProgress(info), .opened)
        XCTAssertNil(TranslationProgress(info))
    }

    // 0.3: the two leaves say the same as the words beside them.
    func testTheLeavesFillAsAPaperIsReadAndTranslated() {
        var info = PaperInfo()
        info.pages = 10
        XCTAssertEqual(LeafProgress(info).read, 0)
        XCTAssertEqual(LeafProgress(info).translated, 0)
        info.opened = Date(); info.lastPage = 5; info.translated = Set(1...3)
        XCTAssertEqual(LeafProgress(info).read, ReadingProgress(info).fraction)
        XCTAssertEqual(LeafProgress(info).translated, 0.3, accuracy: 0.001)
        info.translated = Set(1...10)
        XCTAssertEqual(LeafProgress(info).translated, 1)
    }

    func testAPaperNothingIsKnownAboutShowsItsFile() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let now = Date(timeIntervalSince1970: 1_798_200_000)
        let line = { (days: Double) in PaperMeta.file(pages: 9, added: now.addingTimeInterval(-days * 86400), now: now, calendar: calendar) }
        XCTAssertTrue(line(0).hasPrefix("9 "), "every paper is a PDF: not said")
        XCTAssertEqual(Set([line(0), line(1), line(30), line(500)]).count, 4)
        XCTAssertEqual(PaperMeta.file(pages: 0, added: nil), "PDF")
    }

    // 0.2: "Damluji et al. · | · 2023" and "已撤稿 · … · 2017" on the reviewer's screens.
    func testTheLineUnderATitleIsShortenedInWholePieces() {
        let full = PaperMeta(authors: "Damluji et al.", journal: "Circulation", numbers: "2023 · Cited 142")
        XCTAssertEqual(full.lines(), ["Damluji et al. · Circulation · 2023 · Cited 142", "Damluji et al. · 2023 · Cited 142", "2023 · Cited 142", "2023"])
        XCTAssertEqual(full.lines(showsJournal: false).first, "Damluji et al. · 2023 · Cited 142")
        XCTAssertEqual(PaperMeta(journal: "Circulation").lines(showsJournal: false), ["Circulation"])
        XCTAssertEqual(PaperMeta(authors: "Li", journal: "Circulation").lines(), ["Li · Circulation", "Li"])
        XCTAssertEqual(PaperMeta(text: "PDF · 9").lines(), ["PDF · 9"])
        XCTAssertEqual(PaperMeta().lines(), [])
    }

    func testWhatEachColumnHolds() {
        var unread = PaperInfo(), reading = PaperInfo(), finished = PaperInfo()
        unread.pages = 8
        reading.opened = Date()
        reading.pages = 8
        reading.lastPage = 7
        finished = reading
        finished.lastPage = 8
        finished.starred = true
        let held = { (c: LibraryColumn) in [unread, reading, finished].map(c.holds) }
        XCTAssertEqual(held(.all), [true, true, true])
        XCTAssertEqual(held(.reading), [false, true, false])
        XCTAssertEqual(held(.unread), [true, false, false])
        XCTAssertEqual(held(.starred), [false, false, true])
        // To go on with: read into, not at the end.
        XCTAssertEqual([unread, reading, finished].map(\.isUnderWay), [false, true, false])
    }

    func testForgettingAPaperKeepsTheOthersCovers() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("covers-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let covers = Thumbnails(folder: folder.appendingPathComponent("cache"))
        let papers = ["a.pdf", "a.pdf 2.pdf", "b.pdf"].map { folder.appendingPathComponent($0) }
        for url in papers {
            try UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 60, height: 80)).writePDF(to: url) { $0.beginPage() }
            let image = await covers.image(for: url, width: 32, scale: 1)
            XCTAssertNotNil(image)
        }
        covers.forget(papers[0])
        XCTAssertEqual(papers.map { covers.cached($0, width: 32, scale: 1) != nil }, [false, true, true])
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("cache").path).count, 2)
    }

    func testWhatIsNotATitle() {
        for label in ["ORIGINAL ARTICLE", "Research Article | Open Access", "Review", "临床研究", "ORIGINAL ARTICLE/Medical physics", "R E S E A R C H A R T I C L E"] {
            XCTAssertTrue(PaperTitle.isSectionLabel(label), label)
            XCTAssertNil(PaperInfo(["title": label]).title, label)
        }
        for name in ["Medical physics", "LIPPINCOTT WILLIAMS AND WILKINS", "Journal of Cardiovascular Computed Tomography", "paper_final-2.docx"] { XCTAssertNil(PaperTitle.meaningful(name), name) }
        for title in ["Review of photon-counting CT", "A Case Report of Silent Sinus Syndrome", "冠状动脉成像的临床研究进展", "Attention Is All You Need"] {
            XCTAssertEqual(PaperTitle.meaningful(title), title)
            XCTAssertEqual(PaperInfo(["title": title]).title, title)
        }
    }

    func testTheTitleOfAPageIsItsLargestThatReadsLikeOne() {
        let lines = [("ORIGINAL ARTICLE", 13), ("Medical physics", 18), ("Spectral localizer radiographs", 20), ("for liver fat", 20), ("Li Chen, Ann Lee, Bo Xu", 11),
                     ("We measured forty patients.", 9), ("All of them agreed.", 9), ("The method is simple.", 9), ("It needs a localizer.", 9)].map { PaperTitle.Line(text: $0.0, size: CGFloat($0.1)) }
        XCTAssertEqual(PaperTitle.choose(metadata: nil, lines: lines), "Spectral localizer radiographs for liver fat")
        XCTAssertEqual(PaperTitle.choose(metadata: "Template for authors of articles", lines: lines), "Spectral localizer radiographs for liver fat")
        XCTAssertEqual(PaperTitle.choose(metadata: "Spectral Localizer Radiographs for Liver Fat", lines: lines), "Spectral Localizer Radiographs for Liver Fat")
        XCTAssertNil(PaperTitle.choose(metadata: "Untitled", lines: Array(lines.suffix(4))))
    }

    func testTheRecordsTitleIsShownOnceItIsThisPapers() {
        var info = PaperInfo()
        info.title = "Spectral localizer radiographs for liver"
        var m = PaperMetrics(doi: "10.1/x")
        m.title = "Spectral Localizer <i>Radiographs</i> for Liver Fat"
        info.metrics = m
        info.metrics?.confirmed = true
        XCTAssertEqual(info.shownTitle, "Spectral Localizer Radiographs for Liver Fat")
        info.metrics?.confirmed = false
        info.metrics?.title = "Another study of something else entirely"
        XCTAssertEqual(info.shownTitle, "Spectral localizer radiographs for liver")
    }

    @MainActor
    func testFavouritesAreKeptAndTheLastDecisionCounts() throws {
        let name = "star-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data("%PDF-1.4".utf8).write(to: folder.appendingPathComponent("a.pdf"))
        let store = DocumentStore(folder: folder, arguments: [], defaults: defaults)
        let paper = try XCTUnwrap(store.documents.first)
        store.setStarred(paper, true)
        XCTAssertTrue(DocumentStore(folder: folder, arguments: [], defaults: defaults).info(for: paper).starred)
        // Two devices: the star taken off later stays off, whoever read last.
        var here = store.info(for: paper), there = here
        here.opened = Date()
        there.starred = false
        there.starredAt = Date().addingTimeInterval(60)
        XCTAssertFalse(here.merged(with: there).starred)
        XCTAssertFalse(there.merged(with: here).starred)
    }

    @MainActor
    func testUnopenedPapersGiveTheirLengthAndTitle() async throws {
        let name = "count-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let bounds = CGRect(x: 0, y: 0, width: 200, height: 280)
        try UIGraphicsPDFRenderer(bounds: bounds).writePDF(to: folder.appendingPathComponent("a.pdf")) { c in
            for page in 0 ..< 3 {
                c.beginPage()
                guard page == 0 else { continue }
                let draw = { (text: String, y: CGFloat, size: CGFloat) in (text as NSString).draw(at: CGPoint(x: 8, y: y), withAttributes: [.font: UIFont.systemFont(ofSize: size)]) }
                draw("ORIGINAL ARTICLE", 10, 8)
                draw("Liver fat on localizers", 30, 16)
                for line in 0 ..< 6 { draw("We measured the liver of forty patients.", 70 + CGFloat(line) * 12, 7) }
            }
        }
        try Data("not a pdf".utf8).write(to: folder.appendingPathComponent("b.pdf"))
        let store = DocumentStore(folder: folder, arguments: [], defaults: defaults)
        await store.readFiles()
        let pages = Dictionary(uniqueKeysWithValues: store.documents.map { ($0.lastPathComponent, store.info(for: $0).pages) })
        XCTAssertEqual(pages, ["a.pdf": 3, "b.pdf": 0])
        XCTAssertEqual(store.documents.map { store.title(of: $0) }.sorted(), ["Liver fat on localizers", "b"])
        // Counted, not read.
        XCTAssertEqual(ReadingProgress(store.info(for: try XCTUnwrap(store.documents.first { $0.lastPathComponent == "a.pdf" }))), .unread)
    }
}
