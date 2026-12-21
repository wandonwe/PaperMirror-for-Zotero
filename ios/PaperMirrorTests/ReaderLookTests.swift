// TRACE 6.0 (iOS M5e): where the page's state goes, and the library's order.
import XCTest
@testable import PaperMirror

final class ReaderLookTests: XCTestCase {
    func testQuietStatesGoUnderTheTitle() {
        XCTAssertTrue(RingState.belongsInTitle(error: nil, ring: .translating(0.4)))
        XCTAssertTrue(RingState.belongsInTitle(error: nil, ring: .done))
        XCTAssertTrue(RingState.belongsInTitle(error: nil, ring: .partial(1)))
        XCTAssertTrue(RingState.belongsInTitle(error: nil, ring: nil))
        // states that ask the reader for something keep the capsule with its button
        XCTAssertFalse(RingState.belongsInTitle(error: nil, ring: .failed("NO_API_KEY")))
        XCTAssertFalse(RingState.belongsInTitle(error: nil, ring: .failed("NETWORK")))
        XCTAssertFalse(RingState.belongsInTitle(error: "页面出错", ring: .done))
    }

    func testLibraryOrder() {
        let a = URL(fileURLWithPath: "/l/zeta.pdf"), b = URL(fileURLWithPath: "/l/Alpha 10.pdf"), c = URL(fileURLWithPath: "/l/alpha 9.pdf")
        let titles = [a: "Zeta", b: "Alpha 10", c: "alpha 9"]
        XCTAssertEqual(LibrarySort.recent.order([a, b, c]) { titles[$0]! }, [a, b, c])
        XCTAssertEqual(LibrarySort.title.order([a, b, c]) { titles[$0]! }, [c, b, a])
    }
}
