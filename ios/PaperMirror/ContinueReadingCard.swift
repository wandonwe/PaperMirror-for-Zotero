// The library's "Continue Reading": the paper read last, on a card of its own at the first version's size.
import SwiftUI

struct ContinueReadingCard: View {
    let paper: ShelfPaper
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let progress = ReadingProgress(paper.info)
        HStack(alignment: .center, spacing: 16) {
            BookCoverView(url: paper.url, width: typeSize.isAccessibilitySize ? 56 : 88)
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text("继续阅读").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    if paper.info.starred { StarMark() }
                }
                Text(verbatim: paper.title)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(typeSize.isAccessibilitySize ? 5 : 3)
                    .multilineTextAlignment(.leading)
                    .padding(.trailing, 20) // the … in the corner
                ProgressView(value: progress.fraction).tint(DuoleafTheme.reading).accessibilityHidden(true)
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) { state(progress); Spacer(minLength: 0) }
                    VStack(alignment: .leading, spacing: 2) { state(progress) }
                }
                .lineLimit(1)
            }
        }
        .padding(16)
        .background(DuoleafTheme.cardSurface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    /// The page stands out; the translation is said quietly.
    @ViewBuilder private func state(_ progress: ReadingProgress) -> some View {
        ReadingText(progress: progress).font(.subheadline.weight(.semibold))
        if let translated = TranslationProgress(paper.info) { TranslationText(progress: translated).font(.caption).opacity(0.85) }
    }
}
