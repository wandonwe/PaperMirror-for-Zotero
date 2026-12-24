// TRACE 6.0 (iOS M5c): the open book — when the two leaves sit side by side,
// where the spine goes (the device's fold, else a gutter), and each window
// keeping its own open paper.
import PDFKit
import XCTest
@testable import PaperMirror

@MainActor
final class SpreadLayoutTests: XCTestCase {
    func testSideBySideOnlyWithRoomAndARegularWidth() {
        XCTAssertTrue(SpreadLayout.isSpread(width: 834, regular: true))   // iPad portrait
        XCTAssertTrue(SpreadLayout.isSpread(width: 680, regular: true))
        XCTAssertFalse(SpreadLayout.isSpread(width: 679, regular: true))
        XCTAssertFalse(SpreadLayout.isSpread(width: 932, regular: false)) // a phone in landscape stays one leaf
        XCTAssertFalse(SpreadLayout.isSpread(width: 402, regular: false))
    }

    func testTheSpineIsTheFoldWhenThereIsOne() {
        // No fold: two equal leaves around a 12 pt gutter.
        let even = SpreadLayout.split(width: 836, fold: nil)
        XCTAssertEqual(even.spine, 12)
        XCTAssertEqual(even.leading, 412)
        XCTAssertEqual(even.leading + even.spine + even.trailing, 836)
        XCTAssertFalse(even.fold)
        // A fold (partially open): the leaves end where it starts and begin where it ends.
        let folded = SpreadLayout.split(width: 836, fold: 400...436)
        XCTAssertTrue(folded.fold)
        XCTAssertEqual(folded.leading, 400)
        XCTAssertEqual(folded.spine, 36)
        XCTAssertEqual(folded.trailing, 400)
        // A region far from the middle is not a spine (e.g. a camera): the gutter is used.
        XCTAssertFalse(SpreadLayout.split(width: 836, fold: 10...40).fold)
    }

    func testEachWindowTakesItsOwnPaper() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let library = root.appendingPathComponent("Library")
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        try Data("%PDF-1.4".utf8).write(to: library.appendingPathComponent("a.pdf"))
        let defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        let store = DocumentStore(folder: library, arguments: ["-PMOpen", "a.pdf"], defaults: defaults)
        // The paper waiting at launch goes to the first window that asks, not to every window.
        XCTAssertEqual(store.takeOpened()?.lastPathComponent, "a.pdf")
        XCTAssertNil(store.takeOpened())
        let source = root.appendingPathComponent("b.pdf")
        try Data("%PDF-1.4".utf8).write(to: source)
        let imported = try XCTUnwrap(store.open(importing: source))
        XCTAssertEqual(store.takeOpened(), imported)
        XCTAssertNil(store.takeOpened())
    }

    // iOS audit 2026-12-24: on an iPad a paper just opened ran to its last page — PDFKit's own page changes were answered as the reader's.
    func testOnlyTheReaderMovesTheTranslation() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).pdf")
        let sheet = CGRect(x: 0, y: 0, width: 612, height: 792)
        try UIGraphicsPDFRenderer(bounds: sheet).writePDF(to: file) { c in for _ in 0..<16 { c.beginPage() } }
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 834, height: 1210))
        let host = UIViewController()
        window.rootViewController = host
        window.makeKeyAndVisible()
        let view = OriginalPane.LeafView(frame: CGRect(x: 0, y: 0, width: 411, height: 1210))
        view.displayMode = .singlePageContinuous
        view.autoScales = true
        view.document = PDFDocument(url: file)
        var moves: [(Int, Double)] = []
        let leaf = OriginalPane.Coordinator { moves.append(($0, $1)) }
        leaf.under = 80
        leaf.attach(view)
        leaf.show(1, fraction: 0)
        host.view.addSubview(view)
        let settle = { RunLoop.main.run(until: Date().addingTimeInterval(0.6)) }
        settle()
        XCTAssertEqual(leaf.top?.page, 1)
        // The translation moves: the leaf goes along, exactly, and answers nothing.
        for (page, fraction) in [(8, 0.5), (3, 0.0), (15, 0.25)] {
            leaf.show(page, fraction: fraction)
            settle()
            XCTAssertEqual(leaf.top?.page, page)
            XCTAssertEqual(leaf.top?.fraction ?? -1, fraction, accuracy: 0.02)
        }
        XCTAssertTrue(moves.isEmpty)
        // A finger moves the leaf: the translation is told where it is, and its answer does not move the leaf back.
        let scroll = try XCTUnwrap(view.scroll)
        leaf.byReader = { _ in true }
        scroll.contentOffset.y -= 700
        XCTAssertEqual(moves.count, 1)
        leaf.byReader = { _ in false }
        let there = scroll.contentOffset.y
        leaf.show(2, fraction: 0.9)
        settle()
        XCTAssertEqual(scroll.contentOffset.y, there, accuracy: 1)
        XCTAssertEqual(moves.count, 1)
    }
}
