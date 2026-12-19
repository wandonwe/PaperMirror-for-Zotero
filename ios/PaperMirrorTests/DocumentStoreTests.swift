// TRACE 6.0 (iOS M2a): importing papers and the reader's pm: scheme.
import XCTest
@testable import PaperMirror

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

    func testOpenInLeavesNoSecondCopyInInbox() throws {
        let store = DocumentStore(folder: root.appendingPathComponent("Library"), arguments: [])
        let inbox = try pdf("Shared.pdf", in: root.appendingPathComponent("Inbox"))
        store.open(importing: inbox)
        XCTAssertFalse(FileManager.default.fileExists(atPath: inbox.path))
        XCTAssertEqual(store.documents.map(\.lastPathComponent), ["Shared.pdf"])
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
