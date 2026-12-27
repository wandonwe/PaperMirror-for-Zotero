// DuoLeaf 0.2: the contents in both languages, the search's hits, a figure cut from its page, a paper's reference.
import PDFKit
import XCTest
@testable import DuoLeaf

@MainActor
final class FindingTests: XCTestCase {
    func testTheOutlineIsReadInBothLanguages() {
        let own = [ContentsEntry(id: 0, title: "GAPS IN KNOWLEDGE", page: 2, fraction: 0.1, level: 0), ContentsEntry(id: 1, title: "Methods", page: 3, fraction: 0, level: 1)]
        let told: [[String: Any]] = [["title": "Gaps in Knowledge", "translation": "知识空白"], ["title": "Methods"]]
        let read = ContentsEntry.outline(own, told: told)
        XCTAssertEqual(read.map(\.title), ["Gaps in Knowledge", "Methods"])
        XCTAssertEqual(read.map(\.translation), ["知识空白", nil])
        XCTAssertEqual(read.map(\.page), [2, 3])
        XCTAssertEqual(ContentsEntry.outline(own, told: []), own, "nothing told yet")
        XCTAssertEqual(ContentsEntry.from([["title": "Results", "page": 1, "translation": "结果"]]).first?.translation, "结果")
    }

    func testWhatASearchFound() throws {
        let state = ReaderState()
        state.record(["type": "found", "query": "伪影", "total": 3, "reading": true, "translated": 2,
                      "hits": [["page": 4, "fraction": 0.3, "blockId": "b", "snippet": "运动伪影😀伪影", "marks": [[2, 2], [6, 2]], "inTranslation": true]]])
        let found = try XCTUnwrap(state.found)
        XCTAssertEqual([found.total, found.translated, found.hits.count], [3, 2, 1])
        XCTAssertTrue(found.reading)
        let marked = found.hits[0].marked
        let parts = marked.runs.filter { $0.foregroundColor != nil }.map { String(marked[$0.range].characters) }
        XCTAssertEqual(parts, ["伪影", "伪影"], "counted as the page counts, past an emoji")
        // A paragraph jumped to is marked on the printed leaf, and only for a moment.
        state.record(["type": "flash", "page": 4, "pdfRects": [[10, 20, 110, 40]]])
        XCTAssertEqual(state.flashed, PrintedMark(page: 4, areas: [CGRect(x: 10, y: 20, width: 100, height: 20)]))
        RunLoop.main.run(until: Date().addingTimeInterval(2))
        XCTAssertNil(state.flashed)
    }

    private let figure: [String: Any] = ["key": "figure-2", "kind": "figure", "number": "2", "page": 1, "caption": "Fig. 2. A square.", "translation": " 图 2。 ",
                                         "box": [100, 592, 200, 692], "fraction": 0.12]

    func testAFigureIsCutFromItsPage() throws {
        let entry = try XCTUnwrap(FigureEntry.from([figure, ["key": "table-1", "page": 1]]).first)
        XCTAssertEqual(FigureEntry.from([figure, ["key": "table-1", "page": 1]]).count, 1, "one without a place is none")
        XCTAssertEqual(entry.label, "Fig. 2")
        XCTAssertEqual(entry.translation, "图 2。")
        // A red square 100–200 pt from the left and the top of a Letter page: PDF space counts from below.
        let data = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { c in
            c.beginPage()
            UIColor.red.setFill()
            c.fill(CGRect(x: 100, y: 100, width: 100, height: 100))
        }
        let page = try XCTUnwrap(PDFDocument(data: data)?.page(at: 0))
        let image = try XCTUnwrap(FigurePictures.draw(page, entry.box, width: 300))
        XCTAssertEqual(image.size, CGSize(width: 300, height: 300))
        XCTAssertEqual(colour(image, 5, 5), [255, 0, 0])
        XCTAssertEqual(colour(image, 295, 295), [255, 0, 0])
        // A little larger than the square: paper around it, not mirrored.
        let around = try XCTUnwrap(FigurePictures.draw(page, CGRect(x: 90, y: 592, width: 110, height: 100), width: 110))
        XCTAssertEqual(colour(around, 4, 50), [255, 255, 255])
        XCTAssertEqual(colour(around, 100, 50), [255, 0, 0])
        // Turned pages are cut as they are shown.
        page.rotation = 90
        let turned = try XCTUnwrap(FigurePictures.draw(page, entry.box, width: 60))
        XCTAssertEqual(colour(turned, 30, 30), [255, 0, 0])
        XCTAssertEqual(colour(turned, 2, 57), [255, 0, 0])
        // Never more than there is memory for.
        let large = try XCTUnwrap(FigurePictures.draw(page, CGRect(x: 0, y: 0, width: 612, height: 792), width: 20000))
        XCTAssertLessThan(large.size.width * large.size.height, 16_100_000)
    }

    private func colour(_ image: UIImage, _ x: Int, _ y: Int) -> [Int] {
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        let h = CGFloat(image.cgImage!.height), w = CGFloat(image.cgImage!.width)
        context.draw(image.cgImage!, in: CGRect(x: -CGFloat(x), y: -(h - 1 - CGFloat(y)), width: w, height: h))
        return pixel.prefix(3).map { $0 > 250 ? 255 : $0 < 5 ? 0 : Int($0) }
    }

    func testNamesAsAReferenceWritesThem() {
        let ama = { (name: String) in AuthorName(name).ama }
        XCTAssertEqual(ama("Li Chen"), "Chen L")
        XCTAssertEqual(ama("Jean-Pierre A. Dupont"), "Dupont JPA")
        XCTAssertEqual(ama("Jan van der Berg"), "van der Berg J")
        XCTAssertEqual(ama("John Smith Jr."), "Smith J Jr")
        XCTAssertEqual(ama("Müller, Eva Maria"), "Müller EM")
        XCTAssertEqual(ama("陈力"), "陈力")
        XCTAssertEqual(ama("Plato"), "Plato")
    }

    private func record(authors: [String], biblio: String = #"{"volume":"306","issue":"2","first_page":"e220","last_page":"e231"}"#, retracted: Bool = false) throws -> PaperMetrics {
        let names = authors.map { #"{"author":{"display_name":"\#($0)"}}"# }.joined(separator: ",")
        let json = #"{"title":"Dose &amp; <i>Image</i> Quality in CT.","publication_year":2023,"is_retracted":\#(retracted),"primary_location":{"source":{"id":"https://openalex.org/S1","display_name":"Radiology & Imaging"}},"authorships":[\#(names)],"biblio":\#(biblio)}"#
        return try XCTUnwrap(OpenAlex.work(Data(json.utf8), doi: "10.1148/radiol.220"))
    }

    func testTheReferenceInAMAStyle() throws {
        let two = try record(authors: ["Li Chen", "Ann B. Lee"])
        XCTAssertEqual(Citation.ama(two), "Chen L, Lee AB. Dose & Image Quality in CT. Radiology & Imaging. 2023;306(2):e220-e231. doi:10.1148/radiol.220")
        // Six are named; of seven, three.
        let names = ["Al One", "Bo Two", "Cy Three", "Di Four", "Ed Five", "Fa Six", "Gu Seven"]
        XCTAssertTrue(Citation.ama(try record(authors: Array(names.prefix(6)))).hasPrefix("One A, Two B, Three C, Four D, Five E, Six F. Dose"))
        XCTAssertTrue(Citation.ama(try record(authors: names)).hasPrefix("One A, Two B, Three C, et al. Dose"))
        // Nothing made up where the record says nothing.
        XCTAssertEqual(Citation.ama(try record(authors: [], biblio: "null")), "Dose & Image Quality in CT. Radiology & Imaging. 2023. doi:10.1148/radiol.220")
        XCTAssertTrue(Citation.ama(try record(authors: ["Li Chen"], retracted: true)).contains(" Retracted. "))
        // Kept and read again, the record says the same.
        XCTAssertEqual(PaperMetrics(two.dict).map(Citation.ama), Citation.ama(two))
        XCTAssertEqual(two.authors, ["Li Chen", "Ann B. Lee"])
        XCTAssertTrue(try XCTUnwrap(OpenAlex.workURL(doi: "10.1/x")?.query).contains("biblio"))
    }

    func testTheReferenceAsBibTeX() throws {
        let entry = Citation.bibTeX(try record(authors: ["Li Chen", "Jan van der Berg", "陈力"]))
        XCTAssertEqual(entry, """
        @article{chen2023dose,
          author = {Chen, Li and van der Berg, Jan and {陈力}},
          title = {{Dose \\& Image Quality in CT}},
          journal = {Radiology \\& Imaging},
          year = {2023},
          volume = {306},
          number = {2},
          pages = {e220--e231},
          doi = {10.1148/radiol.220}
        }
        """)
        var bare = PaperMetrics(doi: "10.48550/arXiv.1")
        bare.title = "Müller’s law"
        bare.authors = ["Eva Müller"]
        bare.authorCount = 4
        XCTAssertTrue(Citation.bibTeX(bare).hasPrefix("@misc{mullermuller,\n  author = {Müller, Eva and others}"))
    }
}
