// TRACE 6.0 (Books-B): the papers, the room kept for the bars, and when the
// translate button is offered.
import XCTest
@testable import PaperMirror

@MainActor
final class ReadingLookTests: XCTestCase {
    func testAnUnknownPaperIsThePrintedOne() {
        XCTAssertEqual(PaperTheme(saved: "warm"), .warm)
        XCTAssertEqual(PaperTheme(saved: "quiet"), .original)
        XCTAssertEqual(PaperTheme.original.tint, 0xFFFFFF, "white multiplied changes nothing")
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

    func testTranslateIsOfferedOnlyWhenThereIsSomethingToDo() {
        XCTAssertTrue(ReaderView.offersTranslate(nil))
        XCTAssertTrue(ReaderView.offersTranslate(.failed("NETWORK")))
        XCTAssertFalse(ReaderView.offersTranslate(.translating(0.3)))
        XCTAssertFalse(ReaderView.offersTranslate(.done))
        XCTAssertFalse(ReaderView.offersTranslate(.partial(2)))
    }
}
