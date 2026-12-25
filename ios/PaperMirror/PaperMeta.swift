// iOS library (2026-12-25): the line under a title — authors, journal, year, citations;
// for a paper nothing is known about, its file: "PDF · 9 页 · 今天导入".
import SwiftUI

struct PaperMeta: Equatable {
    /// "Chen 等", the journal, "2023 · 被引 45 · IF 12.1" — or all of it in `text`, for a paper nothing is known about.
    var text: String?
    var authors: String?
    var journal: String?
    var numbers: String?
    var retracted = false

    /// The whole line, for VoiceOver and very large type.
    var line: String { [text, authors, journal, numbers].compactMap { $0 }.joined(separator: " · ") }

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
/// On one line; where it is too long the journal gives way, not the year or the citations.
struct PaperMetaLine: View {
    let meta: PaperMeta
    /// Off where there is no room for a journal's name (the grid).
    var showsJournal = true
    @Environment(\.dynamicTypeSize) private var typeSize

    /// With neither authors nor numbers it is all there is to say.
    private var journal: String? { showsJournal || (meta.authors == nil && meta.numbers == nil) ? meta.journal : nil }
    private var known: Bool { meta.text == nil && !typeSize.isAccessibilitySize }

    var body: some View {
        HStack(spacing: 0) {
            if meta.retracted { Text("已撤稿").foregroundColor(.red).fontWeight(.semibold).fixedSize(); Text(verbatim: " · ").fixedSize() }
            if known {
                if let authors = meta.authors { Text(verbatim: authors).layoutPriority(1); if journal != nil || meta.numbers != nil { dot } }
                if let journal { Text(verbatim: journal); if meta.numbers != nil { dot } }
                if let numbers = meta.numbers { Text(verbatim: numbers).monospacedDigit().fixedSize() }
            } else {
                Text(verbatim: meta.line)
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
        .multilineTextAlignment(.leading)
        .accessibilityElement(children: .combine)
    }

    private var dot: some View { Text(verbatim: " · ").fixedSize() }
}
