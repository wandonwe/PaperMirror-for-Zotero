// TRACE 6.0 (iOS M3a): the bridge's rules, checked without a page.
import XCTest
@testable import PaperMirror

@MainActor
final class NativeBridgeTests: XCTestCase {
    private var root: URL!
    private var bridge: NativeBridge!
    private var defaults: UserDefaults!
    private let service = "PaperMirror.tests.\(UUID().uuidString)"

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defaults = UserDefaults(suiteName: "pm-tests-\(UUID().uuidString)")
        bridge = NativeBridge(defaults: defaults, keychainService: service, dataDir: root.appendingPathComponent("data"), tempDir: root.appendingPathComponent("tmp"))
    }

    override func tearDownWithError() throws {
        try? Keychain(service: service).remove(account: "openai")
        try? FileManager.default.removeItem(at: root)
    }

    func testHTTPOnlyHTTPSOrTheLocalNetwork() {
        for ok in ["https://api.openai.com/v1/chat/completions", "http://127.0.0.1:8787/ping", "http://localhost:11434/api", "http://192.168.1.20:11434", "http://10.0.0.5", "http://172.20.1.1", "http://mac-mini.local:11434"] {
            XCTAssertTrue(NativeBridge.allowed(URL(string: ok)!), ok)
        }
        for bad in ["http://example.com/", "http://8.8.8.8/", "http://172.32.0.1/", "ftp://example.com/", "file:///etc/hosts", "http://192.169.1.1/"] {
            XCTAssertFalse(NativeBridge.allowed(URL(string: bad)!), bad)
        }
    }

    func testFilesOnlyInsideTheAppFolders() async throws {
        let inside = bridge.dataDir.appendingPathComponent("cache/a.txt").path
        _ = try await bridge.handle("fs.writeText", ["path": inside, "text": "你好"])
        let read = try await bridge.handle("fs.readText", ["path": inside]) as? String
        XCTAssertEqual(read, "你好")
        for outside in ["/etc/hosts", bridge.dataDir.path + "/../escape.txt", "relative/path.txt", bridge.dataDir.path + "-sibling/x"] {
            do {
                _ = try await bridge.handle("fs.readText", ["path": outside])
                XCTFail("read outside the app folders: \(outside)")
            } catch {}
        }
    }

    func testKeychainRoundTrip() async throws {
        _ = try await bridge.handle("secrets.add", ["username": "openai", "password": "sk-1"])
        _ = try await bridge.handle("secrets.modify", ["old": "openai", "username": "openai", "password": "sk-2"])
        let all = try await bridge.handle("secrets.search", [:]) as? [[String: String]]
        XCTAssertEqual(all?.first(where: { $0["username"] == "openai" })?["password"], "sk-2")
        _ = try await bridge.handle("secrets.remove", ["username": "openai"])
        let after = try await bridge.handle("secrets.search", [:]) as? [[String: String]]
        XCTAssertNil(after?.first(where: { $0["username"] == "openai" }))
        XCTAssertNil(defaults.dictionary(forKey: NativeBridge.prefsKey)?.values.first(where: { "\($0)".contains("sk-") }), "keys never in prefs")
    }

    func testPrefsPersistAndReachTheNextPage() async throws {
        _ = try await bridge.handle("prefs.set", ["key": "bilingualReader.targetLanguage", "value": "zh-CN"])
        let stored = try await bridge.handle("prefs.get", ["key": "bilingualReader.targetLanguage"]) as? String
        XCTAssertEqual(stored, "zh-CN")
        XCTAssertTrue(bridge.bootScript().contains("\"bilingualReader.targetLanguage\":\"zh-CN\""))
        _ = try await bridge.handle("prefs.clear", ["key": "bilingualReader.targetLanguage"])
        let cleared = try await bridge.handle("prefs.get", ["key": "bilingualReader.targetLanguage"])
        XCTAssertNil(cleared)
    }
}
