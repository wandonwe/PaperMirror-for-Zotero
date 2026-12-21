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

    /// M5f: the page in view, from what the reader page reported, as the island draws it.
    func testThePageInView() throws {
        guard #available(iOS 16.1, *) else { throw XCTSkip("ActivityKit") }
        typealias S = PaperMirrorActivityAttributes.ContentState
        XCTAssertNil(S.page(4, entry: [:]))
        let translating = try XCTUnwrap(S.page(4, entry: ["status": "translating", "blocks": 20, "translated": 5]))
        XCTAssertTrue(translating.single && translating.running)
        XCTAssertEqual(translating.fraction, 0.25, accuracy: 0.001)
        XCTAssertEqual(ActivityRing.color(translating), ActivityRing.translating)
        let laying = try XCTUnwrap(S.page(4, entry: ["status": "done", "blocks": 20, "translated": 20]))
        XCTAssertTrue(laying.running)
        XCTAssertEqual(laying.fraction, 1, accuracy: 0.001)
        let kept = try XCTUnwrap(S.page(4, entry: ["status": "done", "blocks": 20, "overlay.committed": 23, "overlay.replaceable": 24]))
        XCTAssertTrue(kept.finished)
        XCTAssertEqual(kept.failed, 1)
        XCTAssertEqual(ActivityRing.color(kept), ActivityRing.kept)
        let done = try XCTUnwrap(S.page(4, entry: ["overlay.committed": 24, "overlay.replaceable": 24]))
        XCTAssertEqual(ActivityRing.color(done), ActivityRing.done)
        let failed = try XCTUnwrap(S.page(4, entry: ["status": "error", "error": "NETWORK", "blocks": 20, "translated": 3]))
        XCTAssertTrue(failed.finished && failed.error)
        XCTAssertEqual(ActivityRing.color(failed), ActivityRing.failed)
        // the whole paper's states are unchanged
        XCTAssertFalse(S(done: 1, total: 2, failed: 0, page: 2, running: true, paused: false).single)
    }
}
