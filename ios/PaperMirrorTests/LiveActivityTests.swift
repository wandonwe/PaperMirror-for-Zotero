// TRACE 6.0 (iOS M5d): the whole paper's Live Activity — its state, its colour
// (the plugin's), and the link back to the page under way.
import XCTest
@testable import PaperMirror

final class LiveActivityTests: XCTestCase {
    func testStateAndColour() throws {
        guard #available(iOS 16.1, *) else { throw XCTSkip("ActivityKit") }
        typealias S = PaperMirrorActivityAttributes.ContentState
        let running = S(done: 14, total: 28, failed: 0, page: 15, running: true, paused: false)
        XCTAssertEqual(running.fraction, 0.5, accuracy: 0.001)
        XCTAssertFalse(running.finished)
        XCTAssertEqual(ActivityRing.color(running), ActivityRing.translating)
        let finished = S(done: 28, total: 28, failed: 0, page: 0, running: false, paused: false)
        XCTAssertTrue(finished.finished)
        XCTAssertEqual(ActivityRing.color(finished), ActivityRing.done)
        let partly = S(done: 27, total: 28, failed: 1, page: 0, running: false, paused: false)
        XCTAssertEqual(ActivityRing.color(partly), ActivityRing.kept)
        XCTAssertEqual(ActivityRing.color(S(done: 3, total: 28, failed: 0, page: 4, running: true, paused: true)), ActivityRing.kept)
    }

    func testTheLinkOpensThePaperAtThePage() throws {
        guard #available(iOS 16.1, *) else { throw XCTSkip("ActivityKit") }
        let url = PaperMirrorActivityAttributes.link(file: "Attention paper.pdf", page: 9)
        XCTAssertEqual(url.scheme, "pm-open")
        XCTAssertEqual(url.host, "doc")
        XCTAssertEqual(url.path, "/Attention paper.pdf")
        XCTAssertEqual(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first?.value, "9")
        XCTAssertNil(URLComponents(url: PaperMirrorActivityAttributes.link(file: "a.pdf", page: 0), resolvingAgainstBaseURL: false)?.queryItems)
    }
}
