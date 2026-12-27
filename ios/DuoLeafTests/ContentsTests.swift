// TRACE 6.0 (Books-C): the contents (the PDF's outline, the found headings)
// and the way back from a jump.
import PDFKit
import XCTest
@testable import DuoLeaf

@MainActor
final class ContentsTests: XCTestCase {
    private func paper(pages: Int) throws -> PDFDocument {
        let data = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { c in
            for n in 1...pages { c.beginPage(); ("Page \(n)" as NSString).draw(at: CGPoint(x: 72, y: 72)) }
        }
        return try XCTUnwrap(PDFDocument(data: data))
    }

    func testThePdfsOwnOutline() throws {
        let doc = try paper(pages: 4)
        let root = PDFOutline(), first = PDFOutline(), sub = PDFOutline(), last = PDFOutline()
        first.label = " Methods "
        first.destination = PDFDestination(page: try XCTUnwrap(doc.page(at: 1)), at: CGPoint(x: 0, y: 396))
        sub.label = "Patients"
        sub.destination = PDFDestination(page: try XCTUnwrap(doc.page(at: 2)), at: CGPoint(x: 0, y: 792))
        last.label = "References"
        last.destination = PDFDestination(page: try XCTUnwrap(doc.page(at: 3)), at: CGPoint(x: kPDFDestinationUnspecifiedValue, y: kPDFDestinationUnspecifiedValue))
        first.insertChild(sub, at: 0)
        root.insertChild(first, at: 0)
        root.insertChild(last, at: 1)
        doc.outlineRoot = root
        let found = ContentsEntry.outline(of: doc)
        XCTAssertEqual(found.map(\.title), ["Methods", "Patients", "References"])
        XCTAssertEqual(found.map(\.page), [2, 3, 4])
        XCTAssertEqual(found.map(\.level), [0, 1, 0])
        XCTAssertEqual(found[0].fraction, 0.5, accuracy: 0.01)
        XCTAssertEqual(found[2].fraction, 0, "a destination without a height is the top of the page")
        XCTAssertTrue(ContentsEntry.outline(of: try paper(pages: 1)).isEmpty)
    }

    func testTheHeadingsStandInForAMissingOutline() {
        let headings = ContentsEntry.from([["title": "Introduction", "page": 1, "fraction": 0.4, "level": 0],
                                           ["title": "", "page": 2], ["title": "Results", "page": 3, "fraction": 2.0, "level": 1]])
        XCTAssertEqual(headings.map(\.title), ["Introduction", "Results"])
        XCTAssertEqual(headings[1].fraction, 1)
        XCTAssertEqual(ContentsSheet.entries(outline: [], headings: headings), headings)
        let cover = ContentsEntry(id: 0, title: "Cover", page: 1, fraction: 0, level: 0)
        XCTAssertEqual(ContentsSheet.entries(outline: [cover], headings: headings), headings, "one bookmark is not a table of contents")
        XCTAssertEqual(ContentsEntry.current(in: headings, page: 2), headings[0].id)
        XCTAssertNil(ContentsEntry.current(in: [headings[1]], page: 1))
        // 0.3: the title over a page names what the page opens with, not its last section.
        let page = [("Methods", 2, 0.2), ("Results", 2, 0.6), ("Discussion", 3, 0.7), ("Limits", 3, 0.8)].enumerated().map { i, e in
            ContentsEntry(id: i, title: e.0, page: e.1, fraction: e.2, level: 0)
        }
        XCTAssertEqual(ContentsEntry.current(in: page, page: 2), 0)
        XCTAssertEqual(ContentsEntry.current(in: page, page: 3), 1, "Results runs on over the upper half")
        XCTAssertEqual(ContentsEntry.current(in: page, page: 9), 3)
    }

    func testAJumpLeavesAWayBack() {
        XCTAssertNil(JumpBack.after(from: 6, to: 7, existing: nil), "the next page is no jump")
        let back = JumpBack.after(from: 6, to: 26, existing: nil)
        XCTAssertEqual(back, JumpBack(page: 6, target: 26))
        // From the references to the appendix: still back to where the reading was.
        XCTAssertEqual(JumpBack.after(from: 26, to: 28, existing: back), JumpBack(page: 6, target: 28))
        XCTAssertNil(JumpBack.after(from: 26, to: 6, existing: back))
        XCTAssertEqual(back?.stands(at: 28), true)
        XCTAssertEqual(back?.stands(at: 30), false, "reading on from there")
        XCTAssertEqual(back?.stands(at: 6), false)
    }

    func testTheReaderStateFollowsTheJump() {
        let state = ReaderState()
        state.record(["type": "opened", "pages": 30])
        state.record(["type": "page", "page": 6])
        state.record(["type": "contents", "items": [["title": "References", "page": 26, "fraction": 0.2, "level": 0]]])
        XCTAssertEqual(state.contents?.first?.page, 26)
        state.jump(to: 26)
        XCTAssertEqual(state.jumpBack?.page, 6)
        state.record(["type": "page", "page": 26])
        XCTAssertEqual(state.jumpBack?.page, 6)
        state.jump(to: 6)
        XCTAssertNil(state.jumpBack)
    }
}
