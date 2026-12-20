// TRACE 6.0 (iOS M5c): the open book — when the two leaves sit side by side,
// where the spine goes (the device's fold, else a gutter), and each window
// keeping its own open paper.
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
}
