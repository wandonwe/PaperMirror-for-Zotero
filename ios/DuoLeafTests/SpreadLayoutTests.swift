// TRACE 6.0 (iOS M5c): the open book — when the two leaves sit side by side,
// where the spine goes (the device's fold, else a gutter), and each window
// keeping its own open paper.
import PDFKit
import XCTest
@testable import DuoLeaf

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

    func testBothPagesAreDrawnEquallyWide() {
        XCTAssertEqual(SpreadLayout.split(width: 837, fold: nil).page, 412)
        XCTAssertEqual(SpreadLayout.split(width: 760, fold: 400...436).page, 324) // a bar at the side takes from one leaf only
        let a = [1: CGRect(x: 0, y: 100, width: 412, height: 500), 2: CGRect(x: 0, y: 608, width: 412, height: 500)]
        let b = [2: CGRect(x: 424, y: 610, width: 411, height: 500), 3: CGRect(x: 424, y: 1200, width: 411, height: 500)]
        let apart = SpreadLayout.apart(a, b)
        XCTAssertEqual(apart.top, 2)
        XCTAssertEqual(apart.width, 1)
        XCTAssertEqual(apart.pages, 1)
    }

    private func paper(pages: Int, draw: (UIGraphicsPDFRendererContext) -> Void = { _ in }) throws -> URL {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).pdf")
        try UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).writePDF(to: file) { c in
            for _ in 0..<pages { c.beginPage(); draw(c) }
        }
        return file
    }

    private func opened(_ file: URL, quiet: Bool = false, moved: @escaping (Int, Double) -> Void = { _, _ in }) -> (OriginalPane.LeafView, OriginalPane.Coordinator, UIWindow) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 834, height: 1210))
        let host = UIViewController()
        window.rootViewController = host
        window.makeKeyAndVisible()
        let view = OriginalPane.LeafView(frame: CGRect(x: 0, y: 0, width: 411, height: 1210))
        let leaf = OriginalPane.Coordinator(moved: moved)
        leaf.attach(view)
        leaf.open(file, quiet: quiet)
        leaf.under = 80
        leaf.below = 88
        host.view.addSubview(view)
        return (view, leaf, window)
    }

    private func settle(_ seconds: Double = 0.6) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

    // 0.2: the printed page had grey margins and another gap, and a line stood up to 110 pt from its translation.
    func testThePrintedPagesStandWhereTheTranslatedOnesDo() throws {
        let (view, leaf, window) = opened(try paper(pages: 6))
        let height = 411.0 * 792 / 612
        // As reader.html lays them out: 8 pt under the bars, as wide as the leaf, 8 pt between them.
        for (page, fraction) in [(1, -8 / height), (3, 0.0), (4, 0.4), (5, -4 / height)] {
            leaf.show(page, fraction: fraction)
            settle()
            let there = leaf.pagesInView
            XCTAssertGreaterThan(there.count, 1)
            for (n, rect) in there {
                XCTAssertEqual(rect.width, 411, accuracy: 0.5, "page \(n)")
                XCTAssertEqual(rect.minX, 0, accuracy: 0.5, "page \(n)")
                XCTAssertEqual(rect.minY, 80 - fraction * height + Double(n - page) * (height + 8), accuracy: 1, "page \(n) at \(page), \(fraction)")
            }
            XCTAssertEqual(leaf.top?.page, page)
        }
        withExtendedLifetime((view, window)) {}
    }

    func testAParagraphIsMarkedWhereItIsPrinted() throws {
        let (view, leaf, window) = opened(try paper(pages: 2))
        leaf.show(1, fraction: 0)
        settle()
        XCTAssertTrue(leaf.marksInView.isEmpty)
        let area = CGRect(x: 72, y: 600, width: 200, height: 60)
        leaf.marked = PrintedMark(page: 1, areas: [area])
        settle()
        let page = try XCTUnwrap(view.document?.page(at: 0))
        let wanted = view.convert(view.convert(area, from: page), to: nil).insetBy(dx: -5, dy: -4)
        let mark = try XCTUnwrap(leaf.marksInView.first)
        XCTAssertEqual(leaf.marksInView.count, 1)
        XCTAssertEqual(mark.minX, wanted.minX, accuracy: 1.5)
        XCTAssertEqual(mark.minY, wanted.minY, accuracy: 1.5)
        XCTAssertEqual(mark.width, wanted.width, accuracy: 2)
        XCTAssertEqual(mark.height, wanted.height, accuracy: 2)
        leaf.marked = nil
        XCTAssertTrue(leaf.marksInView.isEmpty)
        withExtendedLifetime(window) {}
    }

    /// The colour of a page drawn by itself, at a point of it (from its top left).
    private func colour(_ page: PDFPage, _ x: CGFloat, _ y: CGFloat) -> [Int] {
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.translateBy(x: -x, y: -(792 - y))
        page.draw(with: .cropBox, to: context)
        return pixel.prefix(3).map(Int.init)
    }

    func testByNightTheInkIsLightAndTheHuesStay() throws {
        let file = try paper(pages: 1) { c in
            UIColor.black.setFill(); c.fill(CGRect(x: 100, y: 100, width: 50, height: 50))
            UIColor(red: 0, green: 0, blue: 0.6, alpha: 1).setFill(); c.fill(CGRect(x: 200, y: 100, width: 50, height: 50))
        }
        let (view, leaf, window) = opened(file, quiet: true)
        let page = try XCTUnwrap(view.document?.page(at: 0) as? NightPage, "made for the night from the first page on")
        for (value, want) in zip(colour(page, 400, 400) + colour(page, 125, 125), [24, 24, 24, 231, 231, 231]) { XCTAssertEqual(value, want, accuracy: 6) }
        let blue = colour(page, 225, 125)
        XCTAssertGreaterThan(blue[2], blue[0] + 10)
        XCTAssertGreaterThan(blue[1], 120)
        // By day as printed.
        leaf.quiet = false
        let day = try XCTUnwrap(view.document?.page(at: 0) as? LeafPage)
        XCTAssertFalse(day is NightPage)
        XCTAssertEqual(colour(day, 125, 125), [0, 0, 0])
        leaf.quiet = true
        XCTAssertTrue(view.document?.page(at: 0) is NightPage)
        withExtendedLifetime(window) {}
    }

    // iOS audit 2026-12-24: on an iPad a paper just opened ran to its last page — PDFKit's own page changes were answered as the reader's.
    func testOnlyTheReaderMovesTheTranslation() throws {
        var moves: [(Int, Double)] = []
        let (view, leaf, window) = opened(try paper(pages: 16)) { moves.append(($0, $1)) }
        leaf.show(1, fraction: 0)
        settle()
        XCTAssertEqual(leaf.top?.page, 1)
        // The translation moves: the leaf goes along, exactly, and answers nothing.
        for (page, fraction) in [(8, 0.5), (3, 0.0), (13, 0.25)] {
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
        withExtendedLifetime(window) {}
    }
}
