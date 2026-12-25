// TRACE 6.0 (iOS Books-A): the shelf — covers at the page's own proportions,
// and what the line under a cover says.
import UIKit
import XCTest
@testable import PaperMirror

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
        XCTAssertEqual(ReadingProgress(info).percent, 55)
        XCTAssertEqual(TranslationProgress(info), .part(8, of: 9))
        info.lastPage = 12 // a stale page past the end
        XCTAssertEqual(ReadingProgress(info).percent, 100)
        info.pages = 0
        XCTAssertEqual(ReadingProgress(info), .opened)
        XCTAssertNil(TranslationProgress(info))
    }

    func testAPaperNothingIsKnownAboutShowsItsFile() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let now = Date(timeIntervalSince1970: 1_798_200_000)
        let line = { (days: Double) in PaperMeta.file(pages: 9, added: now.addingTimeInterval(-days * 86400), now: now, calendar: calendar) }
        XCTAssertTrue(line(0).hasPrefix("PDF · "))
        XCTAssertEqual(Set([line(0), line(1), line(30), line(500)]).count, 4)
        XCTAssertEqual(PaperMeta.file(pages: 0, added: nil), "PDF")
    }

    func testTheKindOfArticleIsNotATitle() {
        for label in ["ORIGINAL ARTICLE", "Research Article | Open Access", "Review", "临床研究"] { XCTAssertTrue(SectionLabel.matches(label), label) }
        for title in ["Review of photon-counting CT", "A Case Report of Silent Sinus Syndrome", "冠状动脉成像的临床研究进展"] { XCTAssertFalse(SectionLabel.matches(title), title) }
        XCTAssertNil(PaperInfo(["title": "ORIGINAL ARTICLE"]).title)
        XCTAssertEqual(PaperInfo(["title": "Photon-counting CT of the lung"]).title, "Photon-counting CT of the lung")
    }

    @MainActor
    func testPagesOfUnopenedPapersAreCounted() async throws {
        let name = "count-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let bounds = CGRect(x: 0, y: 0, width: 200, height: 280)
        try UIGraphicsPDFRenderer(bounds: bounds).writePDF(to: folder.appendingPathComponent("a.pdf")) { c in for _ in 0 ..< 3 { c.beginPage() } }
        try Data("not a pdf".utf8).write(to: folder.appendingPathComponent("b.pdf"))
        let store = DocumentStore(folder: folder, arguments: [], defaults: defaults)
        await store.countPages()
        let pages = Dictionary(uniqueKeysWithValues: store.documents.map { ($0.lastPathComponent, store.info(for: $0).pages) })
        XCTAssertEqual(pages, ["a.pdf": 3, "b.pdf": 0])
        // Counted, not read.
        XCTAssertEqual(ReadingProgress(store.info(for: try XCTUnwrap(store.documents.first { $0.lastPathComponent == "a.pdf" }))), .unread)
    }
}
