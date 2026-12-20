// TRACE 6.0 (iOS M4b): the app ships in Simplified Chinese, Traditional Chinese
// and English (Localizable.xcstrings, written by scripts/ios/strings.py).
import XCTest
@testable import PaperMirror

final class LocalizationTests: XCTestCase {
    private func bundle(_ lang: String) throws -> Bundle {
        let app = Bundle(for: DocumentStore.self)
        let path = try XCTUnwrap(app.path(forResource: lang, ofType: "lproj"), "no \(lang).lproj")
        return try XCTUnwrap(Bundle(path: path))
    }

    func testEnglishAndTraditionalChinese() throws {
        XCTAssertEqual(try bundle("en").localizedString(forKey: "设置", value: nil, table: nil), "Settings")
        XCTAssertEqual(try bundle("zh-Hant").localizedString(forKey: "设置", value: nil, table: nil), "設定")
        let line = String(format: try bundle("en").localizedString(forKey: "第 %@ 页已译 · %lld 处保留原文", value: nil, table: nil), "3", 2)
        XCTAssertEqual(line, "Page 3 translated · 2 kept in the original")
        XCTAssertEqual(try bundle("en").localizedString(forKey: "NSLocalNetworkUsageDescription", value: nil, table: "InfoPlist").hasPrefix("Used to connect"), true)
    }
}
