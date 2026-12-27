// iOS library (2026-12-25): the line under a title — authors, journal, year, citations;
// for a paper nothing is known about, its file: "9 页 · 今天导入".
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
        var parts: [String] = []
        if pages > 0 { parts.append(String(localized: "\(pages) 页")) }
        if let added { parts.append(addedOn(added, now: now, calendar: calendar)) }
        return parts.isEmpty ? "PDF" : parts.joined(separator: " · ")
    }

    private static func addedOn(_ date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return String(localized: "今天导入") }
        if let before = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: before) { return String(localized: "昨天导入") }
        let sameYear = calendar.isDate(date, equalTo: now, toGranularity: .year)
        let day = date.formatted(sameYear ? .dateTime.month().day() : .dateTime.year().month().day())
        return String(localized: "\(day)导入")
    }
}

extension PaperMeta {
    /// The line at its fullest, then shorter, each whole in itself: the journal goes first, then the authors, then all
    /// but the year. (0.2: pieces side by side were squeezed to "· | ·" and "· … ·".)
    func lines(showsJournal: Bool = true) -> [String] {
        if let text { return [text] }
        let join = { (parts: [String?]) in parts.compactMap { $0 }.joined(separator: " · ") }
        let year = numbers?.components(separatedBy: " · ").first
        var out: [String] = []
        for line in [showsJournal ? join([authors, journal, numbers]) : "", join([authors, numbers]), numbers ?? "", year ?? "", numbers == nil ? authors ?? journal ?? "" : ""]
        where !line.isEmpty && !out.contains(line) { out.append(line) }
        return out
    }
}

/// A retraction is said first, in red on a mark of its own: not a destructive action, but nothing a reader may miss.
/// The rest is one text on one line, as full as there is room for.
struct PaperMetaLine: View {
    let meta: PaperMeta
    /// Off where there is no room for a journal's name (the grid).
    var showsJournal = true
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    if meta.retracted { RetractedMark() }
                    Text(verbatim: meta.line).lineLimit(3)
                }
            } else {
                HStack(spacing: 6) {
                    if meta.retracted { RetractedMark() }
                    ViewThatFits(in: .horizontal) {
                        ForEach(meta.lines(showsJournal: showsJournal), id: \.self) { Text(verbatim: $0).monospacedDigit().lineLimit(1) }
                    }
                }
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(meta.retracted ? Text("已撤稿") + Text(verbatim: ", \(meta.line)") : Text(verbatim: meta.line))
    }
}

struct RetractedMark: View {
    var body: some View {
        Text("已撤稿")
            .font(.caption2.weight(.bold))
            .foregroundStyle(Color.red)
            .padding(.horizontal, 5)
            .padding(.vertical, 1)
            .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            .fixedSize()
    }
}
