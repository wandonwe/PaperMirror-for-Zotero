// TRACE 6.0 (iOS Books-A): the shelf — covers at the page's own proportions,
// and what the line under a cover says.
import UIKit
import XCTest
@testable import PaperMirror

final class ShelfTests: XCTestCase {
    private func image(_ w: CGFloat, _ h: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1 // whole pixels, as the page's own proportions
        return UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: format).image { _ in }
    }

    func testCoversKeepThePagesProportions() {
        XCTAssertEqual(BookCoverView.aspect(of: nil), 1.38, accuracy: 0.001) // A4-ish until loaded
        XCTAssertEqual(BookCoverView.aspect(of: image(1000, 1414)), 1.414, accuracy: 0.001) // A4
        XCTAssertEqual(BookCoverView.aspect(of: image(1000, 1294)), 1.294, accuracy: 0.001) // US Letter
        XCTAssertEqual(BookCoverView.aspect(of: image(160, 90)), 0.70, accuracy: 0.001) // a slide: kept from going flat
        XCTAssertEqual(BookCoverView.aspect(of: image(100, 300)), 1.48, accuracy: 0.001) // a strip: kept from going tall
    }

    func testTheLineUnderACover() {
        var info = PaperInfo()
        info.pages = 25
        XCTAssertEqual(ShelfProgress(info), .unread)
        info.opened = Date()
        info.lastPage = 16
        XCTAssertEqual(ShelfProgress(info), .read(page: 16, translated: 0, of: 25))
        info.translated = [1, 2, 3, 4, 5]
        XCTAssertEqual(ShelfProgress(info), .read(page: 16, translated: 5, of: 25))
        info.translated = Set(1 ... 25)
        XCTAssertEqual(ShelfProgress(info), .translated)
    }
}
