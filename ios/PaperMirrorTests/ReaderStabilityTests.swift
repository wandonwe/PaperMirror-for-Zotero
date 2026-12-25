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

    // iOS audit 2026-12-24
    private final class Keys: KeyStore {
        var kept = ["openai": "old", "deepl": "d"]
        var refuses: String?
        func set(account: String, secret: String) throws {
            if account == refuses, secret == "new" { throw BridgeError.bad("keychain") }
            kept[account] = secret
        }
        func remove(account: String) throws { kept[account] = nil }
        func all() throws -> [(account: String, secret: String)] { kept.map { ($0.key, $0.value) } }
    }

    func testKeysAreSavedTogetherOrNotAtAll() throws {
        let keys = Keys()
        let s = TranslationSettings(defaults: try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString)), keychain: keys)
        XCTAssertFalse(try s.commitKeys(["openai": ""], removing: []), "nothing typed, nothing deleted")
        keys.refuses = "openai"
        XCTAssertThrowsError(try s.commitKeys(["openai": "new", "qwen": "q"], removing: ["deepl"]))
        XCTAssertEqual(keys.kept, ["openai": "old", "deepl": "d"])
        keys.refuses = nil
        XCTAssertTrue(try s.commitKeys(["openai": "new"], removing: ["deepl", "openai"]))
        XCTAssertEqual(keys.kept, ["openai": "new"], "a key typed anew is not deleted")
    }

    // iOS settings 2026-12-25: the engine page's draft.
    func testTheEnginePageSavesAllItsEditsOrNone() throws {
        let keys = Keys() // openai and deepl have a key
        let s = TranslationSettings(defaults: try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString)), keychain: keys)
        s.setProfile("gemini", baseURL: "", model: "kept")
        let before = EngineDraft(s)
        var d = before
        d.provider = "deepseek"
        d.provider = "openai"
        XCTAssertEqual(d, before, "looking at another service changes nothing")
        d.current.key = " new "
        d.provider = "deepseek"
        d.current.model = "m"
        XCTAssertFalse(d.canTest)
        d.current.key = "k"
        XCTAssertTrue(d.canTest)
        keys.refuses = "openai"
        XCTAssertThrowsError(try d.save(to: s, from: before))
        XCTAssertEqual(EngineDraft(s), before, "nothing was saved")
        keys.refuses = nil
        XCTAssertTrue(try d.save(to: s, from: before))
        XCTAssertEqual(keys.kept, ["openai": "new", "deepl": "d", "deepseek": "k"])
        XCTAssertEqual(s.provider, "deepseek")
        XCTAssertEqual(s.profile("deepseek").model, "m")
        XCTAssertEqual(s.profile("gemini").model, "kept")
        // Saved again without an edit: no key changed.
        let again = EngineDraft(s)
        XCTAssertFalse(try again.save(to: s, from: again))
    }

    func testAKeyIsDeletedOnlyBySaving() throws {
        let keys = Keys()
        let s = TranslationSettings(defaults: try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString)), keychain: keys)
        let before = EngineDraft(s)
        var d = before
        d.removeKey()
        XCTAssertFalse(d.hasKey)
        XCTAssertFalse(d.isConfigured(d.option))
        XCTAssertTrue(d.isRemovingKey)
        XCTAssertNotNil(keys.kept["openai"])
        d.restoreKey()
        XCTAssertEqual(d, before)
        d.removeKey()
        XCTAssertTrue(try d.save(to: s, from: before))
        XCTAssertNil(keys.kept["openai"])
    }

    func testServicesSharingThePagesFollowTheEngine() throws {
        let keys = Keys()
        keys.kept["gemini"] = "g"
        let s = TranslationSettings(defaults: try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString)), keychain: keys)
        XCTAssertEqual(Set(s.partners(of: "openai").map(\.id)), ["deepl", "gemini"])
        s.setParallel(true, ["gemini", "qwen"]) // qwen has no key
        XCTAssertEqual(s.sharing.map(\.id), ["gemini"])
        let before = EngineDraft(s)
        var d = before
        d.provider = "gemini" // the one that shared is the engine now
        _ = try d.save(to: s, from: before)
        XCTAssertTrue(s.sharing.isEmpty)
        XCTAssertFalse(s.parallelEnabled)
    }

    func testEveryServiceIsInAGroup() {
        XCTAssertEqual(Set(Providers.all.map(\.id)).count, Providers.all.count)
        for group in ProviderGroup.allCases { XCTAssertFalse(Providers.all.filter { $0.group == group }.isEmpty) }
        XCTAssertEqual(Providers.option("deepl").group, .other)
        XCTAssertEqual(Providers.option("qwen").group, .regional)
    }

    func testATestOfTheConnectionEndsOnceAndTakesItsLimitWithIt() async {
        let probe = ConnectionProbe()
        probe.limit = 0.5
        let first = Task { await probe.wait() }
        try? await Task.sleep(nanoseconds: 100_000_000)
        probe.finish(.init(ok: true, ms: 5, detail: nil))
        let a = await first.value
        XCTAssertEqual(a?.ok, true)
        // The second starts before the first one's limit would have passed.
        try? await Task.sleep(nanoseconds: 200_000_000)
        probe.limit = 5
        let second = Task { await probe.wait() }
        try? await Task.sleep(nanoseconds: 500_000_000)
        probe.finish(.init(ok: true, ms: 7, detail: nil))
        let b = await second.value
        XCTAssertEqual(b?.ms, 7)
        // Cancelled: the one waiting is let go.
        let third = Task { await probe.wait() }
        try? await Task.sleep(nanoseconds: 100_000_000)
        probe.cancel()
        let c = await third.value
        XCTAssertNil(c)
    }

    func testAnExportSaysWhatItHoldsAndHasItsOwnPlace() {
        let state = ReaderState()
        state.record(["type": "exported", "path": "/tmp/a.pdf", "pages": 8, "total": 12, "kept": 0])
        XCTAssertNil(state.exported)
        XCTAssertEqual(state.partial, PartialExport(url: URL(fileURLWithPath: "/tmp/a.pdf"), pages: 8, total: 12))
        state.record(["type": "exported", "path": "/tmp/b.pdf", "pages": 12, "total": 12, "kept": 0])
        XCTAssertEqual(state.exported?.url.path, "/tmp/b.pdf")
        XCTAssertEqual(ExportedFile.name(paper: "Smith: 2024", language: "zh-CN"), "Smith- 2024 (简体中文)")
        XCTAssertNotEqual(ExportedFile.folder(), ExportedFile.folder())
    }
}
