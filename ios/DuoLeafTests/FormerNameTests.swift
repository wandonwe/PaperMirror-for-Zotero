// DuoLeaf (12-26): what the app kept under its working name is taken over at the first start, and nothing is lost.
import XCTest
@testable import DuoLeaf

final class FormerNameTests: XCTestCase {
    private final class Keys: KeyStore {
        var kept: [String: String]
        var refuses = false
        init(_ kept: [String: String] = [:]) { self.kept = kept }
        func set(account: String, secret: String) throws {
            if refuses { throw BridgeError.bad("keychain") }
            kept[account] = secret
        }
        func remove(account: String) throws { kept[account] = nil }
        func all() throws -> [(account: String, secret: String)] { kept.map { ($0.key, $0.value) } }
    }

    func testSettingsAndLibraryAreTakenOver() throws {
        let suite = UUID().uuidString, defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(["a.pdf": ["pages": 3]], forKey: "PaperMirror.library")
        defaults.set("warm", forKey: "PaperMirror.paperTheme")
        defaults.set("cotton", forKey: "DuoLeaf.paperTheme")
        FormerName.settings(defaults, domain: suite)
        XCTAssertEqual((defaults.dictionary(forKey: "DuoLeaf.library")?["a.pdf"] as? [String: Int])?["pages"], 3)
        XCTAssertEqual(defaults.string(forKey: "DuoLeaf.paperTheme"), "cotton", "what is there already stays")
        XCTAssertNil(defaults.object(forKey: "PaperMirror.library"))
        FormerName.settings(defaults, domain: suite)
        XCTAssertNotNil(defaults.dictionary(forKey: "DuoLeaf.library"), "a second start changes nothing")
    }

    /// The app's own settings, as it finds them at the start.
    func testTheStandardSettingsAreTakenOver() {
        let defaults = UserDefaults.standard
        defaults.set("kept", forKey: "PaperMirror.probe")
        defer { defaults.removeObject(forKey: "DuoLeaf.probe") }
        FormerName.settings(defaults, domain: Bundle.main.bundleIdentifier)
        XCTAssertEqual(defaults.string(forKey: "DuoLeaf.probe"), "kept")
        XCTAssertNil(defaults.string(forKey: "PaperMirror.probe"))
    }

    func testTranslatedPagesAreTakenOver() throws {
        let files = FileManager.default, support = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? files.removeItem(at: support) }
        func put(_ path: String, _ text: String) throws {
            let url = support.appendingPathComponent(path)
            try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url)
        }
        func text(_ path: String) -> String? { try? String(contentsOf: support.appendingPathComponent(path), encoding: .utf8) }
        try put("PaperMirror/cache/p1.json", "one")
        FormerName.folder(in: support)
        XCTAssertEqual(text("DuoLeaf/cache/p1.json"), "one")
        // Both are there: only what is missing is added.
        try put("PaperMirror/cache/p1.json", "older")
        try put("PaperMirror/cache/p2.json", "two")
        FormerName.folder(in: support)
        XCTAssertEqual(text("DuoLeaf/cache/p1.json"), "one")
        XCTAssertEqual(text("DuoLeaf/cache/p2.json"), "two")
        XCTAssertFalse(files.fileExists(atPath: support.appendingPathComponent("PaperMirror").path))
    }

    func testAKeyIsLetGoOnlyWhenItIsKeptUnderTheNewName() {
        let old = Keys(["openai": "o", "deepl": "d"]), new = Keys(["deepl": "newer"])
        new.refuses = true
        FormerName.apiKeys(from: old, to: new)
        XCTAssertEqual(old.kept["openai"], "o")
        new.refuses = false
        FormerName.apiKeys(from: old, to: new)
        XCTAssertEqual(new.kept, ["openai": "o", "deepl": "newer"])
        XCTAssertTrue(old.kept.isEmpty)
    }

    func testEveryServiceHasItsIcon() {
        for service in Providers.all where service.id != "openai-compatible" {
            XCTAssertNotNil(ProviderIcon.official(service.id), service.id)
        }
    }
}
