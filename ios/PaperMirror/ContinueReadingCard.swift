// The library's "Continue Reading" (iOS library, 2026-12-25: a file of its own).
import SwiftUI

/// Books-A, iOS polish: "Continue Reading" — the paper read last in one row: its cover, title, where the reader is, how much is translated.
struct ContinueReadingCard: View {
    let url: URL
    let info: PaperInfo

    private var at: Int { max(info.lastPage, 1) }
    private var read: Double { info.pages > 0 ? min(1, Double(at) / Double(info.pages)) : 0 }
    @Environment(\.dynamicTypeSize) private var typeSize

    private var hasTranslation: Bool { !info.translated.isEmpty && info.pages > 0 }
    private var label: some View { Text("继续阅读").foregroundStyle(Color.accentColor).fontWeight(.semibold) }
    @ViewBuilder private var pages: some View { if info.pages > 0 { Text("读到 \(at)/\(info.pages)").monospacedDigit() } }
    @ViewBuilder private var place: some View { label; if info.pages > 0 { Text(verbatim: "·"); pages } }
    private var translated: some View { Text("已译 \(info.translated.count)/\(info.pages)").monospacedDigit() }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            BookCoverView(url: url, width: 42)
            VStack(alignment: .leading, spacing: 4) {
                // iOS audit: in one line where it fits; else the translated part goes under the title, whole.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 4) { place; if hasTranslation, typeSize <= .xLarge { Text(verbatim: "·"); translated } }
                    HStack(spacing: 4) { place }
                    VStack(alignment: .leading, spacing: 2) { label; pages }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                Text(info.title ?? url.deletingPathExtension().lastPathComponent)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                if hasTranslation, typeSize > .xLarge { translated.font(.caption).foregroundStyle(.secondary) }
                ProgressView(value: read).tint(.accentColor).scaleEffect(x: 1, y: 0.75)
            }
            Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(DuoleafTheme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}
