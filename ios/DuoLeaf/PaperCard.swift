// A paper in the grid: its cover on the shelf itself, no box around it, and under it the title, what is known of it
// and how far it is.
import SwiftUI

struct PaperCard: View {
    let paper: ShelfPaper
    let actions: PaperActions
    let zoom: Namespace.ID

    /// Every cover in a box of one height, A4's: the whole first page is there, a lower one stands on the same line.
    private static let box: CGFloat = 1.42

    var body: some View {
        Button(action: actions.open) {
            VStack(alignment: .leading, spacing: 4) {
                Color.clear
                    .aspectRatio(1 / Self.box, contentMode: .fit)
                    .overlay(alignment: .bottom) {
                        BookCoverView(url: paper.url, corner: 5, tallest: Self.box)
                            .pmZoomSource(id: "cover:\(paper.url.lastPathComponent)", in: zoom)
                    }
                    .padding(.bottom, 10)
                Text(verbatim: paper.title)
                    .font(.paperTitle(.subheadline, for: paper.title))
                    .foregroundStyle(.primary)
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.leading)
                PaperMetaLine(meta: paper.meta, showsJournal: false)
                HStack(spacing: 6) {
                    LeafProgress(paper.info, width: 18)
                    ReadingText(progress: ReadingProgress(paper.info)).font(.caption.weight(.medium)).lineLimit(1)
                    if paper.info.starred { StarMark() }
                }
                .padding(.trailing, 32) // the … stands there
                .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressedPaper())
        .contextMenu { PaperMenuItems(paper: paper, actions: actions) }
        .accessibilityIdentifier("paperCard")
        .overlay(alignment: .bottomTrailing) { PaperMenu(paper: paper, actions: actions).offset(x: 12, y: 6) }
    }
}

/// A paper gives a little under the finger.
struct PressedPaper: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.975 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.snappy(duration: 0.2), value: configuration.isPressed)
    }
}
