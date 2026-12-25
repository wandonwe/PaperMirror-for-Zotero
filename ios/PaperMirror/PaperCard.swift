// iOS library (2026-12-25): a paper in the grid — its cover with the translation on it, two lines of
// title, what is known of it, and at the foot how far it was read.
import SwiftUI

struct PaperCard: View {
    let paper: ShelfPaper
    let actions: PaperActions
    let zoom: Namespace.ID

    /// Every cover in a box of one height; a longer page is cut at its foot, a wide one stands in the middle.
    private static let box: CGFloat = 1.3

    var body: some View {
        Button(action: actions.open) {
            VStack(alignment: .leading, spacing: 6) {
                Color.clear
                    .aspectRatio(1 / Self.box, contentMode: .fit)
                    .overlay {
                        BookCoverView(url: paper.url, corner: 6, tallest: Self.box)
                            .overlay(alignment: .topTrailing) {
                                if let done = TranslationProgress(paper.info) { TranslationBadge(progress: done).padding(6) }
                            }
                            .pmZoomSource(id: "cover:\(paper.url.lastPathComponent)", in: zoom)
                    }
                    .padding(.bottom, 2)
                Text(verbatim: paper.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.leading)
                PaperMetaLine(meta: paper.meta, numbers: false)
                ReadingProgressLabel(progress: ReadingProgress(paper.info))
                    .frame(maxWidth: .infinity, minHeight: 24, alignment: .leading)
            }
            .padding(10)
            .background(DuoleafTheme.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .contextMenu { PaperMenuItems(url: paper.url, actions: actions) }
        .accessibilityIdentifier("paperCard")
        .overlay(alignment: .bottomTrailing) { PaperMenu(url: paper.url, actions: actions) }
    }
}
