// TRACE 6.0 (iOS M5d, M5f): the Live Activity of "Translate the whole paper"
// (once per page) and, M5f, of the page being translated (its blocks), shared by
// the app (which starts and updates it) and the widget extension (which draws it
// on the Lock Screen and in the Dynamic Island while the app is away).
import ActivityKit
import SwiftUI

/// How a page stands once it is laid out, as the plugin counts it (placementTally): what shows its
/// translation, what found no room, and what the service returned nothing for.
struct PageTally: Equatable {
    let placed: Int
    /// Translated, but no room on the page, or on a picture (the translation is in the paragraph's card).
    let unfit: Int
    /// No translation at all.
    let missing: Int
    var kept: Int { unfit + missing }

    init?(_ e: [String: Any]) {
        guard let committed = e["overlay.committed"] as? Int, let replaceable = e["overlay.replaceable"] as? Int else { return nil }
        placed = committed
        unfit = max(0, replaceable - committed) + (e["overlay.keptText"] as? Int ?? 0)
        missing = (e["overlay.untranslated"] as? Int ?? 0) + (e["overlay.tableFailed"] as? Int ?? 0)
    }
}

@available(iOS 16.1, *)
struct DuoLeafActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var done: Int
        var total: Int
        var failed: Int
        /// The page under way (1-based), 0 when finished.
        var page: Int
        var running: Bool
        /// The app was put away and its page stopped: it goes on when the app is back.
        var paused: Bool
        /// M5f: one page (done/total/failed count its blocks; failed = kept in the original), not the whole paper.
        var single: Bool = false
        /// M5f: the page could not be translated (the reader says why).
        var error: Bool = false

        var fraction: Double { total > 0 ? Double(done) / Double(total) : 0 }
        var finished: Bool { !running && (error || done + failed >= total) }

        /// M5f: the page in view, from what the reader page reported about it (its translation, then its overlay).
        static func page(_ page: Int, entry e: [String: Any]) -> Self? {
            let blocks = e["blocks"] as? Int ?? 0, translated = e["translated"] as? Int ?? 0
            if e["error"] != nil || (e["status"] as? String) == "error" {
                return Self(done: translated, total: max(blocks, 1), failed: 0, page: page, running: false, paused: false, single: true, error: true)
            }
            if let tally = PageTally(e) {
                return Self(done: tally.placed, total: max(tally.placed + tally.kept, 1), failed: tally.kept, page: page, running: false, paused: false, single: true)
            }
            guard e["status"] is String else { return nil }
            // translating, then laying out (every block translated; the ring full until the page is placed)
            return Self(done: (e["status"] as? String) == "done" ? blocks : translated, total: max(blocks, 1), failed: 0, page: page, running: true, paused: false, single: true)
        }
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

    static func color(_ s: DuoLeafActivityAttributes.ContentState) -> Color {
        if s.error { return failed }
        if s.finished { return s.failed > 0 ? kept : done }
        if s.paused { return kept }
        return translating
    }
}

@available(iOS 16.1, *)
extension DuoLeafActivityAttributes {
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
