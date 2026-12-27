// iOS library (2026-12-26): a paper in the list — a small cover, two lines of title, what is known of it, its state.
// The rows stand on one surface with hairlines between them, not on a card each.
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
    let star: (Bool) -> Void
    let details: () -> Void
    let delete: () -> Void
}

/// Favourite, details, share and delete: the small … beside a paper, and its long press.
struct PaperMenuItems: View {
    let paper: ShelfPaper
    let actions: PaperActions

    var body: some View {
        let url = paper.url, starred = paper.info.starred
        Button { actions.star(!starred) } label: {
            if starred { Label("取消收藏", systemImage: "star.slash") } else { Label("加入收藏", systemImage: "star") }
        }
        Button(action: actions.details) { Label("论文信息", systemImage: "info.circle") }
        ShareLink(item: url) { Label("分享", systemImage: "square.and.arrow.up") }
        Button(role: .destructive, action: actions.delete) { Label("删除", systemImage: "trash") }
    }
}

struct PaperMenu: View {
    let paper: ShelfPaper
    let actions: PaperActions

    var body: some View {
        Menu { PaperMenuItems(paper: paper, actions: actions) } label: {
            Image(systemName: "ellipsis")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.secondary) // grey itself: in a menu, .secondary is a paler accent
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text("更多"))
    }
}

/// Beside the state of a favourite.
struct StarMark: View {
    var body: some View {
        Image(systemName: "star.fill").font(.caption2).foregroundStyle(DuoleafTheme.star).accessibilityLabel(Text("收藏"))
    }
}

struct PaperRow: View {
    static let coverWidth: CGFloat = 52

    let paper: ShelfPaper
    let actions: PaperActions
    let zoom: Namespace.ID
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 0) {
            Button(action: actions.open) {
                HStack(alignment: typeSize.isAccessibilitySize ? .top : .center, spacing: 14) {
                    BookCoverView(url: paper.url, width: Self.coverWidth, corner: 3).pmZoomSource(id: "row:\(paper.url.lastPathComponent)", in: zoom)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: paper.title)
                            .font(.paperTitle(.subheadline, for: paper.title))
                            .foregroundStyle(.primary)
                            .lineLimit(typeSize.isAccessibilitySize ? 5 : 2)
                            .multilineTextAlignment(.leading)
                        if let translated = paper.info.titleText {
                            Text(verbatim: translated).font(.footnote).foregroundStyle(.secondary).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                        }
                        PaperMetaLine(meta: paper.meta)
                        HStack(spacing: 6) {
                            LeafProgress(paper.info, width: 18)
                            PaperStatusLine(info: paper.info)
                            if paper.info.starred { StarMark() }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.leading, 12)
                .padding(.vertical, 14)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressedPaper())
            .contextMenu { PaperMenuItems(paper: paper, actions: actions) }
            .accessibilityIdentifier("paperCard")
            PaperMenu(paper: paper, actions: actions)
        }
    }
}
