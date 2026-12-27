// DuoLeaf 0.3: the mark's two leaves as the app's own language. The left leaf is the original, the right one its
// translation, wherever they are met: how far a paper was read and translated (LeafProgress), which of the two the
// page shows (LanguageSwitch), whose words a passage is (LeafLabel). Where the leaves overlap both are there at
// once — that colour is the accent, for what can be done.
import SwiftUI

/// One leaf of the mark, in the mark's own box (311 by 258).
struct Leaf: Shape {
    enum Side { case original, translation }
    let side: Side
    static let ratio: CGFloat = 311.0 / 258.0

    func path(in rect: CGRect) -> Path {
        let at = { (x: CGFloat, y: CGFloat) -> CGPoint in
            CGPoint(x: rect.minX + (side == .original ? x : 1 - x) * rect.width, y: rect.minY + y * rect.height)
        }
        var p = Path()
        p.move(to: at(0.02, 0))
        p.addCurve(to: at(0.565, 0.63), control1: at(0.30, 0), control2: at(0.565, 0.33))
        p.addCurve(to: at(0.5, 1), control1: at(0.565, 0.78), control2: at(0.54, 0.91))
        p.addCurve(to: at(0, 0.46), control1: at(0.20, 1), control2: at(0, 0.78))
        p.addLine(to: at(0, 0.024))
        p.addQuadCurve(to: at(0.02, 0), control: at(0, 0))
        p.closeSubpath()
        return p
    }
}

/// A paper's state at a glance: the left leaf fills as it is read, the right one as it is translated.
struct LeafProgress: View {
    let read: Double
    let translated: Double
    var width: CGFloat = 22

    init(_ info: PaperInfo, width: CGFloat = 22) {
        read = ReadingProgress(info).fraction
        translated = info.pages > 0 ? min(1, Double(info.translated.count) / Double(info.pages)) : 0
        self.width = width
    }

    var body: some View {
        ZStack {
            leaf(.original, DuoleafTheme.original, read)
            leaf(.translation, DuoleafTheme.translation, translated)
        }
        .frame(width: width, height: width / Leaf.ratio)
        .accessibilityHidden(true) // the words beside it say the same
    }

    private func leaf(_ side: Leaf.Side, _ color: Color, _ share: Double) -> some View {
        Leaf(side: side).fill(color.opacity(0.18))
            .overlay {
                // From the stem up. The first page is already something to see.
                Leaf(side: side).fill(color.opacity(0.88))
                    .mask(alignment: .bottom) {
                        GeometryReader { g in
                            Rectangle().frame(height: g.size.height * (share > 0 ? max(0.16, share) : 0)).frame(maxHeight: .infinity, alignment: .bottom)
                        }
                    }
            }
            .animation(.smooth(duration: 0.5), value: share)
    }
}

/// Whose words follow: a small leaf and the name.
struct LeafLabel: View {
    let side: Leaf.Side

    var body: some View {
        HStack(spacing: 5) {
            Leaf(side: side)
                .fill(DuoleafTheme.leaf(side))
                .frame(width: 14, height: 14 / Leaf.ratio)
                // Half the mark's box is the other leaf's.
                .frame(width: 8, alignment: side == .original ? .leading : .trailing)
                .accessibilityHidden(true)
            (side == .original ? Text("原文") : Text("译文")).font(.caption.weight(.semibold)).foregroundStyle(DuoleafTheme.leaf(side))
        }
    }
}

/// Original and translation, both always in sight: the leaf lies under the one the page shows. A tap anywhere turns
/// to the other.
struct LanguageSwitch: View {
    @Binding var original: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button { original.toggle() } label: {
            HStack(spacing: 0) {
                letter("A", on: original)
                letter("\u{6587}", on: !original)
            }
            .background(alignment: original ? .leading : .trailing) {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(original ? DuoleafTheme.original : DuoleafTheme.translation)
                    .frame(width: 36, height: 32)
            }
            .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: original)
            .padding(.horizontal, 6)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .modifier(TurnFeedback(turned: original))
    }

    private func letter(_ s: String, on: Bool) -> some View {
        Text(verbatim: s)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(on ? Color.white : Color.secondary)
            .frame(width: 36, height: 32)
    }
}

/// A light tick as the page turns to its other language (iOS 17 and later).
private struct TurnFeedback: ViewModifier {
    let turned: Bool
    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) { content.sensoryFeedback(.selection, trigger: turned) } else { content }
    }
}

extension Font {
    /// A paper's title, set as papers are: in a serif. A Chinese, Japanese or Korean one has none on the system: a few
    /// Latin letters in it stood out in another face.
    static func paperTitle(_ style: Font.TextStyle, for title: String) -> Font {
        .system(style, design: title.range(of: #"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]"#, options: .regularExpression) == nil ? .serif : .default).weight(.semibold)
    }
}
