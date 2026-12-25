// iOS library (2026-12-25): under a title — authors, year, journal, and in the list a line of numbers;
// for a paper nothing is known about, its file: "PDF · 9 页 · 今天导入".
import SwiftUI

/// What journals print above a title: the kind of article, not its name. Titles are read without it now
/// (src/web/readerActions.ts, the same expression); a label kept as a title earlier is not shown.
enum SectionLabel {
    static let pattern = #"^((open access|original|regular|full length|invited|clinical|brief|short|rapid|mini|special|scientific|technical|research|review|case|systematic) )*(articles?|papers?|research|investigations?|contributions?|communications?|reports?|reviews?|letters?|notes?|series|work|study|editorial|commentary|perspectives?|viewpoint|open access|letter to the editor|论著|综述|原著|临床研究|临床论著|病例报告)( open access)?$"#

    static func matches(_ title: String) -> Bool {
        let plain = title.lowercased().split { !($0.isLetter || $0.isNumber) }.joined(separator: " ")
        return plain.range(of: pattern, options: .regularExpression) != nil
    }
}

struct PaperMeta: Equatable {
    var text: String
    /// "被引 45 · IF 12.1 · Q1", if known.
    var numbers: String?
    var retracted = false

    static func file(pages: Int, added: Date?, now: Date = Date(), calendar: Calendar = .current) -> String {
        var parts = ["PDF"]
        if pages > 0 { parts.append(String(localized: "\(pages) 页")) }
        if let added { parts.append(addedOn(added, now: now, calendar: calendar)) }
        return parts.joined(separator: " · ")
    }

    private static func addedOn(_ date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return String(localized: "今天导入") }
        if let before = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: before) { return String(localized: "昨天导入") }
        let sameYear = calendar.isDate(date, equalTo: now, toGranularity: .year)
        let day = date.formatted(sameYear ? .dateTime.month().day() : .dateTime.year().month().day())
        return String(localized: "\(day)导入")
    }
}

/// A retraction is said first, in red: not a destructive action, but nothing a reader may miss.
struct PaperMetaLine: View {
    let meta: PaperMeta
    /// The numbers on a line of their own (there is no room for one in the grid).
    let numbers: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Group {
                if meta.retracted { Text("已撤稿").foregroundColor(.red).fontWeight(.semibold) + Text(verbatim: " · " + meta.text) }
                else { Text(verbatim: meta.text) }
            }
            .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
            if numbers, let line = meta.numbers { Text(verbatim: line).monospacedDigit().lineLimit(1) }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.leading)
    }
}
