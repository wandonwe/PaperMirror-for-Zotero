// TRACE 6.0 (iOS M5b): the reader's status (the plugin's five-colour ring and
// the action each state calls for), the numbers marked on the card, the
// reading record (title, last page), and the page's new messages.
import XCTest
@testable import PaperMirror

@MainActor
final class ReaderChromeTests: XCTestCase {
    func testTheRingFollowsThePluginStates() {
        XCTAssertEqual(RingState.of(["status": "translating", "translated": 3, "blocks": 12]), .translating(0.25))
        XCTAssertEqual(RingState.of(["status": "done"]), .layout)
        XCTAssertEqual(RingState.of(["status": "done", "overlay.committed": 24, "overlay.replaceable": 24]), .done)
        XCTAssertEqual(RingState.of(["status": "done", "overlay.committed": 22, "overlay.replaceable": 24]), .partial(2))
        // Paragraphs the service returned nothing for are beside `replaceable`, and count as kept.
        XCTAssertEqual(RingState.of(["status": "done", "overlay.committed": 24, "overlay.replaceable": 24, "overlay.untranslated": 3]), .partial(3))
        XCTAssertEqual(RingState.of(["status": "error", "error": "NO_API_KEY"]), .failed("NO_API_KEY"))
        XCTAssertNil(RingState.of([:]))
        // A real share, never a spinner; whole when finished.
        XCTAssertEqual(RingState.translating(0.25).progress, 0.25, accuracy: 0.001)
        XCTAssertEqual(RingState.done.progress, 1)
        // Each state's action.
        XCTAssertEqual(RingState.failed("INVALID_API_KEY").action, .settings)
        XCTAssertEqual(RingState.failed("NETWORK").action, .retry)
        XCTAssertNil(RingState.failed("NO_TEXT_LAYER").action)
        XCTAssertNil(RingState.done.action)
    }

    /// A page with paragraphs left in English is not "translated", neither in its line nor in the library.
    func testAPageMissingParagraphsSaysSo() {
        let state = ReaderState()
        state.record(["type": "translation", "page": 1, "status": "done", "translated": 5, "blocks": 9])
        state.record(["type": "overlay", "page": 1, "committed": 5, "replaceable": 5, "untranslated": 4, "tableFailed": 0])
        XCTAssertEqual(state.wholePages[1], false)
        XCTAssertTrue(state.translatedPages.contains(1), "what there is can be exported")
        XCTAssertTrue(state.progressLine?.contains("4") == true)
        state.record(["type": "overlay", "page": 1, "committed": 8, "replaceable": 9, "untranslated": 0, "tableFailed": 0])
        XCTAssertEqual(state.wholePages[1], true, "translated, one paragraph without room")
    }

    /// Waiting for a busy service is said, until the page gets on.
    func testWaitingForTheServiceIsSaid() {
        let state = ReaderState()
        state.record(["type": "translation", "page": 1, "status": "translating", "translated": 0, "blocks": 9])
        let before = state.progressLine
        state.record(["type": "waiting", "page": 1, "waiting": "RATE_LIMITED"])
        XCTAssertNotNil(state.progressLine)
        XCTAssertNotEqual(state.progressLine, before)
        XCTAssertTrue(state.viewBusy)
        state.record(["type": "translation", "page": 1, "status": "translating", "translated": 0, "blocks": 9])
        XCTAssertEqual(state.progressLine, before)
    }

    func testNumbersAreMarkedForChecking() {
        let text = "P < 0.05 at 12–18 months, 95% CI 1.2-3.4; n = 1,024"
        let found = NumberMarks.ranges(in: text).map { String(text[$0]) }
        XCTAssertEqual(found, ["0.05", "12–18", "95%", "1.2-3.4", "1,024"])
        let marked = NumberMarks.marked(text)
        XCTAssertEqual(String(marked.characters), text, "the text itself is unchanged")
    }

    func testTheRecordKeepsTheTitleAndTheLastPage() throws {
        let library = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        let a = library.appendingPathComponent("a.pdf")
        try Data("%PDF-1.4".utf8).write(to: a)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        let store = DocumentStore(folder: library, arguments: [], defaults: defaults)
        store.noteOpened(a, pages: 28)
        store.notePage(a, page: 9)
        store.noteTitle(a, title: "  Attention Is All You Need ")
        let again = DocumentStore(folder: library, arguments: [], defaults: defaults)
        XCTAssertEqual(again.info(for: a).lastPage, 9)
        XCTAssertEqual(again.info(for: a).title, "Attention Is All You Need")
    }

    func testThePageMessages() {
        let state = ReaderState()
        state.record(["type": "title", "title": "A Paper"])
        state.record(["type": "chrome", "hidden": true])
        state.record(["type": "explanation", "id": "b1", "sections": [["label": "Syntax", "text": "…"]]])
        state.record(["type": "explanation", "id": "b2", "error": "NO_API_KEY"])
        state.record(["type": "retranslated", "id": "b1", "ok": true])
        state.record(["type": "exported", "path": "/tmp/x.pdf", "pages": 1, "kept": 0])
        XCTAssertEqual(state.title, "A Paper")
        XCTAssertTrue(state.chromeHidden)
        XCTAssertEqual(state.explanations["b1"], .success([ExplanationSection(label: "Syntax", text: "…")]))
        XCTAssertEqual(state.explanations["b2"], .failure("NO_API_KEY"))
        XCTAssertEqual(state.retranslated["b1"], true)
        XCTAssertEqual(state.exported?.url.path, "/tmp/x.pdf")
    }
}
