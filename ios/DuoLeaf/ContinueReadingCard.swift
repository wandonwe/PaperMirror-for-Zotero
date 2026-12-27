// The library's "Continue Reading": the paper read last, its cover and how far it is, on the light of the two leaves.
import SwiftUI

struct ContinueReadingCard: View {
    let paper: ShelfPaper
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var wide: Bool { sizeClass == .regular }

    var body: some View {
        HStack(alignment: typeSize.isAccessibilitySize ? .top : .center, spacing: wide ? 28 : 18) {
            BookCoverView(url: paper.url, width: typeSize.isAccessibilitySize ? 56 : wide ? 132 : 96, corner: 5)
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Text("继续阅读").font(.footnote.weight(.semibold)).foregroundStyle(Color.accentColor)
                    if paper.info.starred { StarMark() }
                }
                .padding(.trailing, 32) // the … in the corner
                Text(verbatim: paper.title)
                    .font(.paperTitle(wide ? .title2 : .headline, for: paper.title))
                    .foregroundStyle(.primary)
                    .lineLimit(typeSize.isAccessibilitySize ? 5 : 3)
                if let translated = paper.info.titleText {
                    Text(verbatim: translated).font(wide ? .body : .footnote).foregroundStyle(.secondary).lineLimit(wide ? 2 : 1)
                }
                HStack(spacing: 8) {
                    LeafProgress(paper.info, width: 26)
                    PaperStatusLine(info: paper.info)
                }
                .padding(.top, wide ? 10 : 4)
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(wide ? 28 : 18)
        .background {
            shape.fill(DuoleafTheme.cardSurface)
                .overlay(shape.fill(LinearGradient(colors: [DuoleafTheme.original.opacity(0.10), DuoleafTheme.translation.opacity(0.12)], startPoint: .leading, endPoint: .trailing)))
        }
        .contentShape(shape)
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 26, style: .continuous) }
}
