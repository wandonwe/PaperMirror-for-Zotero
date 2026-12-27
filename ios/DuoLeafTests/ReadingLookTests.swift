// TRACE 6.0 (Books-B): the papers, the room kept for the bars, and when the
// translate button is offered.
import SwiftUI
import XCTest
@testable import DuoLeaf

@MainActor
final class ReadingLookTests: XCTestCase {
    func testAnUnknownPaperIsThePrintedOne() {
        XCTAssertEqual(PaperTheme(saved: "warm"), .warm)
        XCTAssertEqual(PaperTheme(saved: "quiet"), .quiet)
        XCTAssertEqual(PaperTheme(saved: "unknown"), .original)
        XCTAssertEqual(PaperTheme.original.tint, 0xFFFFFF, "white multiplied changes nothing")
    }

    // 0.2: a white page by night, with white letters on the glass over it.
    func testTheQuietPaperComesByNight() {
        XCTAssertEqual(PaperTheme.shown(saved: "warm", night: true, autoQuiet: true), .quiet)
        XCTAssertEqual(PaperTheme.shown(saved: "warm", night: false, autoQuiet: true), .warm)
        XCTAssertEqual(PaperTheme.shown(saved: "warm", night: true, autoQuiet: false), .warm)
        XCTAssertEqual(PaperTheme.shown(saved: "quiet", night: false, autoQuiet: false), .quiet)
        // What floats over a paper is drawn for the paper.
        XCTAssertEqual(PaperTheme.allCases.map(\.scheme), [.light, .light, .light, .dark])
    }

    func testATappedPaperIsTheOneShown() {
        for night in [false, true] {
            for auto in [false, true] {
                for paper in PaperTheme.allCases {
                    let next = PaperTheme.chosen(paper, night: night, autoQuiet: auto)
                    XCTAssertEqual(PaperTheme.shown(saved: (next.saved ?? .cotton).rawValue, night: night, autoQuiet: next.autoQuiet), paper)
                }
            }
        }
        // Quiet by night already: the day's paper is kept.
        XCTAssertNil(PaperTheme.chosen(.quiet, night: true, autoQuiet: true).saved)
    }

    func testTheTextFollowsTheSystemsSize() {
        XCTAssertEqual(ReadingView.size(body: 17, added: 0), 17)
        XCTAssertEqual(ReadingView.size(body: 28.4, added: 2), 30)
        XCTAssertEqual(ReadingView.size(body: 14, added: -20), 13, "never as small as the printed page")
        XCTAssertEqual(ReadingView.size(body: 53, added: 9), 40)
    }

    func testThePageSaysWhichViewItShows() {
        let state = ReaderState()
        state.record(["type": "view", "view": "page"])
        XCTAssertEqual(state.viewShown, .page)
    }

    func testTheRoomForTheBarsStaysWhileTheyComeAndGo() {
        let first = BarInsets().following(width: 393, safeTop: 59, safeBottom: 34, barsHidden: false)
        // the navigation bar arrives a moment later
        let shown = first.following(width: 393, safeTop: 103, safeBottom: 34, barsHidden: false)
        XCTAssertEqual(shown, BarInsets(width: 393, top: 103, bottom: 102))
        XCTAssertEqual(shown.following(width: 393, safeTop: 59, safeBottom: 34, barsHidden: true), shown)
        XCTAssertEqual(shown.following(width: 393, safeTop: 80, safeBottom: 34, barsHidden: false), shown, "on their way back in")
        // turned on its side
        XCTAssertEqual(shown.following(width: 852, safeTop: 44, safeBottom: 21, barsHidden: false), BarInsets(width: 852, top: 44, bottom: 89))
    }

    // iPhone Duo: the bar at the side goes with the others; the page's width does not follow it.
    func testTheRoomOfABarAtTheSideIsKeptWhileItIsAway() {
        let shown = BarInsets().following(width: 466, safeTop: 82, safeBottom: 34, safeTrailing: 84, barsHidden: false)
        XCTAssertEqual(shown.trailing, 84)
        XCTAssertEqual(shown.following(width: 466, safeTop: 0, safeBottom: 34, safeTrailing: 0, barsHidden: true), shown)
        // Opened: another window, another bar.
        XCTAssertEqual(shown.following(width: 669, safeTop: 82, safeBottom: 34, safeTrailing: 0, barsHidden: false).trailing, 0)
    }

    /// "Translate this paper" is asked once; the button comes back only where something did not come.
    func testThePaperIsAskedForOnce() {
        func action(_ ring: RingState?, missing: Int = 0, whileReading: Bool = true, asked: Bool = false, capsule: Bool = false) -> ReaderView.MainAction? {
            ReaderView.mainAction(ring: ring, missing: missing, whileReading: whileReading, asked: asked, capsule: capsule)
        }
        XCTAssertEqual(action(nil), .paper)
        XCTAssertNil(action(nil, asked: true), "asked before: nothing to press on the next page")
        XCTAssertEqual(action(nil, whileReading: false, asked: true), .page)
        for ring in [RingState.translating(0.3), .layout, .done] { XCTAssertNil(action(ring)) }
        XCTAssertNil(action(.partial(2)), "no room on the page: nothing to ask the service again")
        XCTAssertEqual(action(.partial(3), missing: 2, asked: true), .retryMissing(2))
        XCTAssertNil(action(.failed("NETWORK"), capsule: true), "the capsule has the button")
        XCTAssertEqual(action(.failed("NETWORK")), .retryPage, "the capsule was swiped away")
        XCTAssertNil(action(.failed("NO_TEXT_LAYER")))
    }

    func testThePaperRemembersThatItWasAskedFor() {
        var info = PaperInfo()
        XCTAssertFalse(PaperInfo(info.dict).follows)
        info.follows = true
        XCTAssertTrue(PaperInfo(info.dict).follows)
    }
}
