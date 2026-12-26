// TRACE 6.0 (iOS M2a): importing papers and the reader's pm: scheme.
import XCTest
@testable import DuoLeaf

@MainActor
final class DocumentStoreTests: XCTestCase {
    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func pdf(_ name: String, in dir: URL) throws -> URL {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(name)
        try Data("%PDF-1.4\n%%EOF\n".utf8).write(to: url)
        return url
    }

    func testImportCopiesIntoTheLibraryAndOpensIt() throws {
        let library = root.appendingPathComponent("Library")
        let store = DocumentStore(folder: library, arguments: [])
        let source = try pdf("Paper.pdf", in: root.appendingPathComponent("Elsewhere"))
        store.open(importing: source)
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["Paper.pdf"])
        XCTAssertEqual(store.opened?.lastPathComponent, "Paper.pdf")
        XCTAssertTrue(FileManager.default.fileExists(atPath: source.path), "a file from the Files app stays where it was")
        XCTAssertNil(store.lastError)
    }

    func testTheSameNameTwiceGetsANumber() throws {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [])
        store.open(importing: try pdf("Paper.pdf", in: root.appendingPathComponent("A")))
        store.open(importing: try pdf("Paper.pdf", in: root.appendingPathComponent("B")))
        XCTAssertEqual(Set(store.documents.map(\.lastPathComponent)), ["Paper.pdf", "Paper 2.pdf"])
        XCTAssertEqual(store.opened?.lastPathComponent, "Paper 2.pdf")
    }

    // 0.2: the same paper brought in twice was "Paper 2.pdf", with a reading record of its own.
    func testTheSamePaperIsNotCopiedTwice() throws {
        let name = UUID().uuidString, defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [], defaults: defaults)
        let write = { (path: String, fill: String) throws -> URL in
            let url = self.root.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(("%PDF-1.4\n" + String(repeating: fill, count: 600)).utf8).write(to: url)
            return url
        }
        let first = try XCTUnwrap(store.open(importing: try write("A/Paper.pdf", "a")))
        let inbox = try write("Inbox/Renamed.pdf", "a")
        XCTAssertEqual(store.open(importing: inbox), first)
        XCTAssertFalse(FileManager.default.fileExists(atPath: inbox.path))
        XCTAssertEqual(store.opened, first)
        XCTAssertNotNil(store.info(for: first).opened)
        XCTAssertTrue(store.importAll([try write("B/Paper.pdf", "a"), try write("C/Paper.pdf", "c")]))
        // Another paper of the same name and length is another paper.
        XCTAssertEqual(Set(store.documents.map(\.lastPathComponent)), ["Paper.pdf", "Paper 2.pdf"])
    }

    func testTheSamplePaperComesWithTheApp() throws {
        let name = UUID().uuidString, defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [], defaults: defaults)
        let sample = try XCTUnwrap(store.openSample())
        XCTAssertEqual(store.openSample(), sample)
        XCTAssertEqual(store.documents, [sample])
    }

    func testOpenInLeavesNoSecondCopyInInbox() throws {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [])
        let inbox = try pdf("Shared.pdf", in: root.appendingPathComponent("Inbox"))
        store.open(importing: inbox)
        XCTAssertFalse(FileManager.default.fileExists(atPath: inbox.path))
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["Shared.pdf"])
    }

    // iOS audit 2026-12-24: any path with "/Inbox/" in it was taken for the app's own, and the original deleted.
    func testAnInboxFolderOfTheReadersKeepsItsFiles() throws {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [])
        for folder in ["ThirdParty/Inbox", "ThirdParty/Inbox/Research", "Inbox/Mine"] {
            let original = try pdf("a.pdf", in: root.appendingPathComponent(folder))
            XCTAssertNotNil(store.open(importing: original))
            XCTAssertTrue(FileManager.default.fileExists(atPath: original.path), folder)
        }
    }

    func testSeveralAtOnceSayWhatDidNotComeIn() throws {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [])
        let good = try pdf("a.pdf", in: root.appendingPathComponent("A")), gone = root.appendingPathComponent("A/gone.pdf")
        XCTAssertTrue(store.importAll([good, gone, root.appendingPathComponent("A/notes.txt")]))
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["a.pdf"])
        XCTAssertEqual(store.lastError?.contains("gone.pdf"), true)
        XCTAssertNil(store.opened)
        XCTAssertFalse(store.importAll([gone]))
        XCTAssertFalse(store.importAll([]))
    }

    func testACopyThatFailedLeavesTheInboxAlone() throws {
        let library = root.appendingPathComponent("Library")
        let store = DocumentStore(folder: library, arguments: [])
        let inbox = try pdf("Shared.pdf", in: root.appendingPathComponent("Inbox"))
        try FileManager.default.removeItem(at: library)
        XCTAssertNil(store.open(importing: inbox))
        XCTAssertTrue(FileManager.default.fileExists(atPath: inbox.path))
    }

    func testLaunchArgumentOpensOnlyAPaperInTheLibrary() throws {
        let library = root.appendingPathComponent("Library")
        _ = try pdf("sample.pdf", in: library)
        XCTAssertEqual(DocumentStore(folder: library, arguments: ["app", "-PMOpen", "sample.pdf"]).opened?.lastPathComponent, "sample.pdf")
        XCTAssertNil(DocumentStore(folder: library, arguments: ["app", "-PMOpen", "missing.pdf"]).opened)
        XCTAssertNil(DocumentStore(folder: library, arguments: ["app", "-PMOpen", "../sample.pdf"]).opened, "no path outside the library")
    }

    func testDeleteRemovesTheCopyAndClosesIt() throws {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [])
        store.open(importing: try pdf("Paper.pdf", in: root.appendingPathComponent("A")))
        let copy = try XCTUnwrap(store.opened)
        store.delete(copy)
        XCTAssertTrue(store.documents.isEmpty)
        XCTAssertNil(store.opened)
        XCTAssertFalse(FileManager.default.fileExists(atPath: copy.path))
    }
}

final class AppSchemeHandlerTests: XCTestCase {
    private let doc = URL(fileURLWithPath: "/tmp/paper.pdf")
    private func file(_ s: String) -> URL? { AppSchemeHandler.file(for: URL(string: s)!, document: doc) }

    func testServesTheReaderAndPDFJSData() {
        XCTAssertNotNil(file("pm://app/reader.html"), "Web/reader.html is in the app bundle")
        XCTAssertNotNil(file("pm://app/reader.js"))
        XCTAssertNotNil(file("pm://app/pdf.worker.min.mjs"))
        XCTAssertNotNil(file("pm://app/cmaps/UniGB-UCS2-H.bcmap"), "CJK CMaps")
        XCTAssertNotNil(file("pm://app/standard_fonts/FoxitSerif.pfb"))
        XCTAssertEqual(file("pm://doc/current.pdf"), doc)
    }

    func testServesNothingElse() {
        XCTAssertNil(file("pm://app/../Info.plist"))
        XCTAssertNil(file("pm://app/%2E%2E/Info.plist"))
        XCTAssertNil(file("pm://app/other/reader.js"), "only the two PDF.js folders")
        XCTAssertNil(file("pm://app/cmaps/../reader.js"))
        XCTAssertNil(file("pm://app/"))
        XCTAssertNil(file("pm://doc/other.pdf"))
        XCTAssertNil(file("pm://elsewhere/reader.html"))
    }
}

// M4d: the library remembers, per paper, when it was read, its page count and the translated pages.
@MainActor
final class LibraryInfoTests: XCTestCase {
    func testReadingRecordOrdersAndForgets() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let library = root.appendingPathComponent("Library")
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        let a = library.appendingPathComponent("a.pdf"), b = library.appendingPathComponent("b.pdf")
        try Data("%PDF-1.4".utf8).write(to: a)
        try Data("%PDF-1.4".utf8).write(to: b)
        // a is the newer file; reading b puts it first.
        try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -100)], ofItemAtPath: b.path)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        let store = DocumentStore(folder: library, arguments: [], defaults: defaults)
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["a.pdf", "b.pdf"])
        // 0.2: a copy whose file is newer (iCloud, a backup) does not go before the paper brought in later.
        defaults.set(["a.pdf": ["imported": 1000.0], "b.pdf": ["imported": 2000.0]], forKey: DocumentStore.infoKey)
        store.reload()
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["b.pdf", "a.pdf"])
        defaults.removeObject(forKey: DocumentStore.infoKey)
        store.reload()
        store.noteOpened(b, pages: 12)
        // iOS audit: at once, not after the next look at the folder.
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["b.pdf", "a.pdf"])
        store.noteTranslated(b, page: 1)
        store.noteTranslated(b, page: 2)
        store.noteTranslated(b, page: 2)
        store.noteTranslated(b, page: 3)
        store.noteTranslated(b, page: 3, whole: false) // found to miss paragraphs: no longer counted
        store.reload()
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["b.pdf", "a.pdf"])
        XCTAssertEqual(store.info(for: b).pages, 12)
        XCTAssertEqual(store.info(for: b).translated, [1, 2])
        XCTAssertNotNil(store.info(for: b).opened)
        // A second store reads the same record.
        let again = DocumentStore(folder: library, arguments: [], defaults: defaults)
        XCTAssertEqual(again.info(for: b).translated, [1, 2])
        again.delete(b)
        XCTAssertEqual(again.info(for: b), PaperInfo())
        XCTAssertNil((defaults.dictionary(forKey: DocumentStore.infoKey) ?? [:])["b.pdf"])
    }
}
