// iOS iCloud sync: two devices and a plain folder standing in for the iCloud container.
import XCTest
@testable import DuoLeaf

@MainActor
final class SyncEngineTests: XCTestCase {
    private var root: URL!
    private var cloud: URL { root.appendingPathComponent("cloud") }

    override func setUp() { root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString) }
    override func tearDown() { try? FileManager.default.removeItem(at: root) }

    /// One device: its library, its page cache, its engine.
    @MainActor private final class Device {
        let store: DocumentStore
        let engine: SyncEngine
        let cache: URL
        let inbox: URL

        init(_ name: String, root: URL, cloud: URL) throws {
            let home = root.appendingPathComponent(name)
            cache = home.appendingPathComponent("cache")
            inbox = home.appendingPathComponent("elsewhere")
            try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
            store = DocumentStore(folder: home.appendingPathComponent("Library"), arguments: [], defaults: try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString)))
            engine = SyncEngine(remote: cloud, library: store.folder, cache: cache, memory: home.appendingPathComponent("sync.json"))
        }

        func add(_ name: String, _ text: String) throws -> URL {
            let file = inbox.appendingPathComponent(name)
            try Data("%PDF-1.4 \(text)".utf8).write(to: file)
            let url = try XCTUnwrap(store.open(importing: file))
            store.opened = nil
            return url
        }

        @discardableResult
        func sync() async throws -> SyncOutcome {
            let out = try await engine.pass(store.documents.map { LocalPaper(url: $0, info: store.info(for: $0)) }, open: Set(store.reading.keys))
            store.take(out)
            return out
        }

        func delete(_ url: URL) async {
            store.delete(url)
            await engine.noteDeleted(url.lastPathComponent)
        }

        var names: [String] { store.documents.map(\.lastPathComponent).sorted() }
        func paper(_ name: String) -> URL { store.folder.appendingPathComponent(name) }
        func info(_ name: String) -> PaperInfo { store.info(for: paper(name)) }
    }

    private func devices() throws -> (Device, Device) { (try Device("a", root: root, cloud: cloud), try Device("b", root: root, cloud: cloud)) }

    /// Everything in the container with its contents, to see that a pass wrote nothing.
    private func stamps() -> [String: Date] {
        var out: [String: Date] = [:]
        for case let url as URL in FileManager.default.enumerator(at: cloud, includingPropertiesForKeys: [.contentModificationDateKey]) ?? .init() {
            out[url.path] = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        }
        return out
    }

    func testAPaperAndItsPlaceReachTheOtherDevice() async throws {
        let (a, b) = try devices()
        let paper = try a.add("Study.pdf", "one")
        a.store.noteOpened(paper, pages: 12)
        a.store.notePage(paper, page: 7)
        a.store.noteTitle(paper, title: "A Study of Things")
        try await a.sync()
        let first = try await b.sync()
        XCTAssertEqual(Array(first.added.keys), ["Study.pdf"])
        XCTAssertEqual(b.names, ["Study.pdf"])
        XCTAssertEqual(b.info("Study.pdf").lastPage, 7)
        XCTAssertEqual(b.info("Study.pdf").title, "A Study of Things")
        XCTAssertEqual(try Data(contentsOf: b.paper("Study.pdf")), try Data(contentsOf: paper))
        // Read on over there.
        try await Task.sleep(nanoseconds: 20_000_000)
        b.store.noteOpened(b.paper("Study.pdf"))
        b.store.notePage(b.paper("Study.pdf"), page: 9)
        try await b.sync()
        try await a.sync()
        XCTAssertEqual(a.info("Study.pdf").lastPage, 9)
        // Nothing new: nothing written (a write would be news to every device, for ever).
        try await b.sync()
        let before = stamps()
        let quietA = try await a.sync(), quietB = try await b.sync()
        XCTAssertTrue(quietA.updated.isEmpty && quietB.updated.isEmpty)
        XCTAssertEqual(stamps(), before)
    }

    func testADeletionReachesTheOtherDeviceButALossDoesNot() async throws {
        let (a, b) = try devices()
        let paper = try a.add("Study.pdf", "one")
        _ = try a.add("Other.pdf", "two")
        try await a.sync()
        try await b.sync()
        // A file that went missing is not a deletion: it comes back.
        try FileManager.default.removeItem(at: b.paper("Other.pdf"))
        b.store.reload()
        try await b.sync()
        XCTAssertEqual(b.names, ["Other.pdf", "Study.pdf"])
        // Being read on b: it goes once b has closed it.
        b.store.beginReading(b.paper("Study.pdf"))
        await a.delete(paper)
        try await a.sync()
        try await b.sync()
        XCTAssertEqual(b.names, ["Other.pdf", "Study.pdf"])
        b.store.endReading(b.paper("Study.pdf"))
        try await b.sync()
        XCTAssertEqual(b.names, ["Other.pdf"])
        XCTAssertEqual(a.names, ["Other.pdf"])
        // Added again afterwards, it is there again, on both.
        try await Task.sleep(nanoseconds: 20_000_000)
        _ = try b.add("Study.pdf", "one")
        try await b.sync()
        try await a.sync()
        XCTAssertEqual(a.names, ["Other.pdf", "Study.pdf"])
        XCTAssertEqual(b.names, ["Other.pdf", "Study.pdf"])
    }

    func testTurningSyncOnNeverTakesAPaperThatWasNotShared() async throws {
        let (a, b) = try devices()
        let paper = try a.add("Study.pdf", "one")
        _ = try b.add("Mine.pdf", "one") // the same PDF, never synced from b
        try await a.sync()
        try await Task.sleep(nanoseconds: 20_000_000)
        await a.delete(paper)
        try await a.sync()
        try await b.sync()
        XCTAssertEqual(b.names, ["Mine.pdf"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: b.paper("Mine.pdf").path))
    }

    func testTwoPapersOfOneNameAndOnePaperTwice() async throws {
        let (a, b) = try devices()
        _ = try a.add("paper.pdf", "one")
        _ = try b.add("paper.pdf", "two")
        try await a.sync()
        try await b.sync()
        try await a.sync()
        XCTAssertEqual(a.names, ["paper 2.pdf", "paper.pdf"])
        XCTAssertEqual(b.names, ["paper 2.pdf", "paper.pdf"])
        // The same PDF on both devices is one paper.
        _ = try a.add("same.pdf", "three")
        _ = try b.add("other name.pdf", "three")
        try await a.sync()
        try await b.sync()
        try await a.sync()
        XCTAssertEqual(a.names.count, 3)
        XCTAssertEqual(b.names.count, 3)
        // One of two copies deleted: the paper stays.
        _ = try a.add("copy.pdf", "three")
        try await a.sync()
        await a.delete(a.paper("copy.pdf"))
        try await a.sync()
        try await b.sync()
        XCTAssertEqual(b.names.count, 3)
    }

    func testTranslationsGoAlong() async throws {
        let (a, b) = try devices()
        let paper = try a.add("Study.pdf", "one")
        a.store.noteCacheDir(paper, "ios_abc-abc")
        let page = a.cache.appendingPathComponent("ios_abc-abc/page-1.json")
        try FileManager.default.createDirectory(at: page.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("{\"t\":1}".utf8).write(to: page)
        try await a.sync()
        try await b.sync()
        XCTAssertEqual(try Data(contentsOf: b.cache.appendingPathComponent("ios_abc-abc/page-1.json")), try Data(contentsOf: page))
        // A folder that is not a plain name is not followed.
        XCTAssertFalse(SyncEngine.isPlain("../x"))
        XCTAssertFalse(SyncEngine.isPlain("a/b"))
        XCTAssertFalse(SyncEngine.isPlain(".."))
        XCTAssertTrue(SyncEngine.isPlain("ios_abc-abc"))
        await a.delete(paper)
        try await a.sync()
        let left = try FileManager.default.subpathsOfDirectory(atPath: cloud.path).filter { $0.hasSuffix(".pdf") || $0.contains("Translations/") }
        XCTAssertEqual(left, [], "deleted: neither the PDF nor its translations stay in iCloud")
    }

    func testRecordsMergeTheSameEitherWay() {
        var x = PaperInfo(), y = PaperInfo()
        x.opened = Date(timeIntervalSince1970: 100); x.lastPage = 3; x.translated = [1]; x.title = "T"
        y.opened = Date(timeIntervalSince1970: 200); y.lastPage = 8; y.translated = [2]; y.notThese = ["10.1/a"]
        x.titleText = "\u{9898}"
        var m = PaperMetrics(doi: "10.1/A")
        m.fetched = Date(timeIntervalSince1970: 50)
        x.metrics = m
        XCTAssertEqual(x.merged(with: y), y.merged(with: x))
        let z = x.merged(with: y)
        XCTAssertEqual(z.lastPage, 8)
        XCTAssertEqual(z.translated, [1, 2])
        XCTAssertEqual(z.title, "T")
        XCTAssertEqual(z.titleText, "\u{9898}")
        XCTAssertEqual(PaperInfo(z.dict).titleText, "\u{9898}")
        XCTAssertNil(z.metrics, "refused on the other device")
        XCTAssertNil(SyncRecord(Data(#"{"id":"../../x","name":"a.pdf"}"#.utf8)))
    }
}

/// The switch in the settings: off by itself, a pass when it is turned on, and how it stands.
@MainActor
final class LibrarySyncTests: XCTestCase {
    private var root: URL!
    private var defaults: UserDefaults!

    override func setUp() async throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: root) }

    private func made(_ find: @escaping () async -> URL?) throws -> (DocumentStore, LibrarySync) {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [], defaults: defaults)
        return (store, LibrarySync(store: store, defaults: defaults, data: root.appendingPathComponent("data"), find: find))
    }

    private func wait(_ sync: LibrarySync, _ until: (LibrarySync.Status) -> Bool) async throws {
        for _ in 0..<100 where !until(sync.status) { try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertTrue(until(sync.status), "\(sync.status)")
    }

    func testTurnedOnItSyncsAndSaysWhen() async throws {
        let cloud = root.appendingPathComponent("cloud")
        let (store, sync) = try made { cloud }
        let file = root.appendingPathComponent("a.pdf")
        try Data("%PDF-1.4 a".utf8).write(to: file)
        XCTAssertNotNil(store.open(importing: file))
        XCTAssertFalse(sync.isOn)
        XCTAssertNil(sync.last)
        await sync.pass()
        XCTAssertFalse(FileManager.default.fileExists(atPath: cloud.path), "off: nothing leaves the library")
        sync.turn(true)
        try await wait(sync) { if case .done = $0 { return true } else { return false } }
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cloud.appendingPathComponent("Papers").path).filter { $0.hasSuffix(".pdf") }.count, 1)
        let last = try XCTUnwrap(sync.last)
        // Off again: the papers stay, here and there; the next start knows when it was.
        sync.turn(false)
        XCTAssertEqual(sync.status, .off)
        XCTAssertEqual(store.documents.count, 1)
        let (_, again) = try made { cloud }
        XCTAssertFalse(again.isOn)
        XCTAssertEqual(again.last?.timeIntervalSince1970 ?? 0, last.timeIntervalSince1970, accuracy: 0.01)
    }

    func testWithoutAnAccountItSaysSo() async throws {
        let (_, sync) = try made { nil }
        sync.turn(true)
        try await wait(sync) { $0 == .unavailable }
        XCTAssertNil(sync.last)
    }

    /// The tests' app is built without a container, as a clone of the project is: the settings show the switch, not to be turned.
    func testABuildWithoutAContainerDoesNotOfferIt() {
        XCTAssertNil(LibrarySync.container)
        XCTAssertFalse(LibrarySync.offered)
    }
}
