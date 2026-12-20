// TRACE 6.0 (iOS M5d): the Live Activity of "Translate the whole paper",
// shared by the app (which starts and updates it, once per page) and the
// widget extension (which draws it on the Lock Screen and in the Dynamic Island).
import ActivityKit
import SwiftUI

@available(iOS 16.1, *)
struct PaperMirrorActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var done: Int
        var total: Int
        var failed: Int
        /// The page under way (1-based), 0 when finished.
        var page: Int
        var running: Bool
        /// The app was put away and its page stopped: it goes on when the app is back.
        var paused: Bool

        var fraction: Double { total > 0 ? Double(done) / Double(total) : 0 }
        var finished: Bool { !running && done + failed >= total }
    }

    /// The paper's title, and its file in the library (for the link back).
    var title: String
    var file: String
}

/// The plugin's ring colours (src/ui/statusCapsule.ts), each one a state.
@available(iOS 16.1, *)
enum ActivityRing {
    static let translating = Color(red: 0x6C / 255, green: 0x9B / 255, blue: 0xFF / 255)
    static let done = Color(red: 0x37 / 255, green: 0xC8 / 255, blue: 0x71 / 255)
    static let kept = Color(red: 0xF5 / 255, green: 0xA6 / 255, blue: 0x23 / 255)
    static let failed = Color(red: 0xFF / 255, green: 0x6B / 255, blue: 0x6B / 255)

    static func color(_ s: PaperMirrorActivityAttributes.ContentState) -> Color {
        if s.finished { return s.failed > 0 ? kept : done }
        if s.paused { return kept }
        return translating
    }
}

@available(iOS 16.1, *)
extension PaperMirrorActivityAttributes {
    /// pm-open://doc/<file>?page=<n>: the paper, at the page under way.
    static func link(file: String, page: Int) -> URL {
        var c = URLComponents()
        c.scheme = "pm-open"
        c.host = "doc"
        c.path = "/" + file
        if page > 0 { c.queryItems = [URLQueryItem(name: "page", value: String(page))] }
        return c.url ?? URL(string: "pm-open://doc")!
    }
}
