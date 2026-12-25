// iOS library (2026-12-25): a paper in the list — its cover, the title in full where it fits, what is
// known of it, and at the foot how far it was read and how much is translated.
import SwiftUI

/// What a row or a card shows of a paper.
struct ShelfPaper {
    let url: URL
    let info: PaperInfo
    let title: String
    let meta: PaperMeta
}

struct PaperActions {
    let open: () -> Void
    let details: () -> Void
    let delete: () -> Void
}

/// Details, share and delete: the small … beside a paper, and its long press.
struct PaperMenuItems: View {
    let url: URL
    let actions: PaperActions

    var body: some View {
        Button(action: actions.details) { Label("论文信息", systemImage: "info.circle") }
        ShareLink(item: url) { Label("分享", systemImage: "square.and.arrow.up") }
        Button(role: .destructive, action: actions.delete) { Label("删除", systemImage: "trash") }
    }
}

struct PaperMenu: View {
    let url: URL
    let actions: PaperActions

    var body: some View {
        Menu { PaperMenuItems(url: url, actions: actions) } label: {
            Image(systemName: "ellipsis")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.secondary) // grey itself: in a menu, .secondary is a paler accent
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text("更多"))
    }
}

struct PaperRow: View {
    let paper: ShelfPaper
    let actions: PaperActions
    let zoom: Namespace.ID
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: actions.open) {
            HStack(alignment: .top, spacing: 12) {
                // The cover is too small for a capsule on it: here the translation stands beside the progress.
                BookCoverView(url: paper.url, width: 56).pmZoomSource(id: "row:\(paper.url.lastPathComponent)", in: zoom)
                VStack(alignment: .leading, spacing: 5) {
                    Text(verbatim: paper.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(typeSize.isAccessibilitySize ? 6 : 3)
                        .multilineTextAlignment(.leading)
                    PaperMetaLine(meta: paper.meta, numbers: true)
                    Spacer(minLength: 0)
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { status }
                        VStack(alignment: .leading, spacing: 4) { status }
                    }
                    .padding(.trailing, 36) // the … stands there
                }
                Spacer(minLength: 0)
            }
            // as tall as the cover at least, so the status stands at the foot
            .fixedSize(horizontal: false, vertical: true)
            .padding(12)
            .background(DuoleafTheme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
        .contextMenu { PaperMenuItems(url: paper.url, actions: actions) }
        .accessibilityIdentifier("paperCard")
        .overlay(alignment: .bottomTrailing) { PaperMenu(url: paper.url, actions: actions) }
    }

    @ViewBuilder private var status: some View {
        ReadingProgressLabel(progress: ReadingProgress(paper.info))
        if let done = TranslationProgress(paper.info) { TranslationBadge(progress: done) }
    }
}
