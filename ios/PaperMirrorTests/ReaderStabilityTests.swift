// TRACE 6.0 (iOS M5a): the reader keeps its place. Settings saved without a
// change do not reload the page; a reload (new settings, or WebKit's page
// process ended) comes back to the page in view; a missing key makes the
// progress line open the settings; unsaved fields survive a provider switch.
import XCTest
@testable import PaperMirror

@MainActor
final class ReaderStabilityTests: XCTestCase {
    private func settings() throws -> TranslationSettings {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        return TranslationSettings(defaults: defaults, keychain: Keychain(service: "PaperMirror.tests.\(UUID().uuidString)"))
    }

    func testSavingTheSameSettingsIsNoChange() throws {
        let s = try settings()
        s.setProfile("openai", baseURL: "https://example.org", model: "m1")
        let before = SettingsSnapshot(s)
        // Saved again as they were (another provider untouched and empty): no change, no reload.
        s.setProfile("openai", baseURL: "https://example.org", model: "m1")
        s.setProfile("deepseek", baseURL: "", model: " ")
        s.provider = s.provider
        XCTAssertEqual(before, SettingsSnapshot(s))
        s.setProfile("openai", baseURL: "https://example.org", model: "m2")
        XCTAssertNotEqual(before, SettingsSnapshot(s))
        let model = SettingsSnapshot(s)
        s.targetLanguage = "en"
        XCTAssertNotEqual(model, SettingsSnapshot(s))
    }

    func testAReloadComesBackToThePageInView() {
        let state = ReaderState()
        state.record(["type": "opened", "pages": 30])
        state.record(["type": "page", "page": 12])
        state.record(["type": "translation", "page": 12, "status": "error", "error": "NO_API_KEY"])
        XCTAssertTrue(state.needsSettings, "a missing key: the line opens the settings")
        XCTAssertNotNil(state.progressLine)
        state.prepareReload()
        XCTAssertEqual(state.resumePage, 12)
        XCTAssertNil(state.progressLine, "what the old page said no longer holds")
        XCTAssertFalse(state.needsSettings)
        XCTAssertTrue(state.translation.isEmpty)
        // The first page drawn after the reload sends the reader back (no web view here: only the bookkeeping).
        state.record(["type": "rendered", "page": 1])
        XCTAssertNil(state.resumePage)
        XCTAssertEqual(state.rendered, 1)
    }

    // iOS audit 2026-12-24
    func testASuccessfulRetryForgetsTheError() {
        let state = ReaderState()
        state.record(["type": "translation", "page": 1, "status": "error", "error": "NETWORK"])
        XCTAssertEqual(state.ring, .failed("NETWORK"))
        state.record(["type": "translation", "page": 1, "status": "translating", "translated": 1, "blocks": 4])
        XCTAssertEqual(state.ring, .translating(0.25))
        XCTAssertTrue(state.viewBusy)
        state.record(["type": "translation", "page": 1, "status": "done", "translated": 4, "blocks": 4])
        XCTAssertEqual(state.ring, .layout)
        state.record(["type": "overlay", "page": 1, "committed": 4, "replaceable": 4])
        XCTAssertEqual(state.ring, .done)
        // A paragraph translated again keeps the page's numbers; a new run of the page does not.
        state.record(["type": "translation", "page": 1, "status": "done", "translated": 4, "blocks": 4])
        XCTAssertEqual(state.ring, .done)
        state.record(["type": "translation", "page": 1, "status": "translating", "translated": 0, "blocks": 4])
        XCTAssertEqual(state.ring, .translating(0))
    }

    func testAReloadStartsWithNothingShownAndNothingRunning() {
        let state = ReaderState()
        state.record(["type": "overlay", "page": 1, "committed": 1, "replaceable": 3])
        state.record(["type": "whole", "done": 1, "total": 9, "failed": 0, "page": 2, "running": true])
        XCTAssertTrue(state.wholeRunning)
        state.prepareReload()
        XCTAssertTrue(state.translatedPages.isEmpty)
        XCTAssertFalse(state.wholeRunning, "the menu offers the whole paper again")
    }

    func testAnInvalidKeyAlsoOpensTheSettingsButANetworkErrorDoesNot() {
        XCTAssertTrue(ReaderState.needsSettings(["error": "INVALID_API_KEY"]))
        XCTAssertFalse(ReaderState.needsSettings(["error": "NETWORK"]))
        XCTAssertFalse(ReaderState.needsSettings(["status": "done"]))
    }

    func testDraftsAreValues() {
        var drafts: [String: ProviderDraft] = [:]
        drafts["openai"] = ProviderDraft(baseURL: "https://a", model: "m", key: "k")
        drafts["deepseek"] = ProviderDraft(baseURL: "", model: "x", key: "")
        XCTAssertEqual(drafts["openai"]?.key, "k")
        XCTAssertEqual(drafts.count, 2)
    }
}
