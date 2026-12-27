// DuoLeaf 0.3: what the app does, shown instead of told: a page whose two languages meet at an edge that can be moved.
// The numbers and the drawing stay where they are.
import SwiftUI

struct TurningPage: View {
    @State private var share: CGFloat = 0.62
    @State private var held = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.locale) private var locale

    private var traditional: Bool { locale.language.script?.identifier == "Hant" }

    var body: some View {
        GeometryReader { g in
            let edge = g.size.width * share
            ZStack(alignment: .topLeading) {
                page(.original).mask(alignment: .leading) { Rectangle().frame(width: edge).frame(maxWidth: .infinity, alignment: .leading) }
                page(.translation).mask(alignment: .trailing) { Rectangle().frame(width: max(0, g.size.width - edge)).frame(maxWidth: .infinity, alignment: .trailing) }
                handle.position(x: edge, y: g.size.height * 0.60)
            }
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.08), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.06), radius: 3, y: 1)
            .shadow(color: .black.opacity(0.12), radius: 24, y: 12)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 4)
                .onChanged { held = true; share = min(0.94, max(0.06, $0.location.x / max(1, g.size.width))) })
        }
        .aspectRatio(1.28, contentMode: .fit)
        .environment(\.colorScheme, .light) // paper is white
        .dynamicTypeSize(.large) // a picture, not a text to read
        .task {
            guard !reduceMotion else { share = 0.5; return }
            // Once over and back, then it rests in the middle: a hint, not a loop.
            for stop in [0.22, 0.78, 0.5] {
                try? await Task.sleep(nanoseconds: 900_000_000)
                if held || Task.isCancelled { return }
                withAnimation(.easeInOut(duration: 1.5)) { share = stop }
                try? await Task.sleep(nanoseconds: 1_500_000_000)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("同一页论文，一半是英文原文，一半是译文，排在相同的位置"))
        .accessibilityAddTraits(.isImage)
    }

    private var handle: some View {
        ZStack {
            Rectangle().fill(Color(red: 0.05, green: 0.43, blue: 0.5)).frame(width: 1.5, height: 600)
            LeafMark().frame(width: 20).padding(10).pmGlass(in: Circle(), interactive: true)
        }
        .frame(width: 44, height: 44)
    }

    private func page(_ side: Leaf.Side) -> some View {
        let en = side == .original
        return VStack(alignment: .leading, spacing: 9) {
            Text(verbatim: en ? "Heart Rate and Image Quality" : traditional ? "\u{5FC3}\u{7387}\u{8207}\u{5F71}\u{50CF}\u{54C1}\u{8CEA}" : "\u{5FC3}\u{7387}\u{4E0E}\u{56FE}\u{50CF}\u{8D28}\u{91CF}")
                .font(.system(size: 17, weight: .bold, design: en ? .serif : .default))
            LeafLabel(side: side).scaleEffect(0.9, anchor: .leading)
            HStack(alignment: .top, spacing: 14) {
                Text(verbatim: en ? "At a low heart rate, 9 of 58 patients (15.5%) had a motion artifact, against 24 of 62 (38.7%) at a high one."
                    : traditional ? "\u{4F4E}\u{5FC3}\u{7387}\u{7D44} 58 \u{540D}\u{60A3}\u{8005}\u{4E2D}\u{6709} 9 \u{540D}\u{FF08}15.5%\u{FF09}\u{51FA}\u{73FE}\u{904B}\u{52D5}\u{5047}\u{5F71}\u{FF0C}\u{8F03}\u{9AD8}\u{5FC3}\u{7387}\u{7D44} 62 \u{540D}\u{4E2D}\u{6709} 24 \u{540D}\u{FF08}38.7%\u{FF09}\u{3002}"
                    : "\u{4F4E}\u{5FC3}\u{7387}\u{7EC4} 58 \u{540D}\u{60A3}\u{8005}\u{4E2D}\u{6709} 9 \u{540D}\u{FF08}15.5%\u{FF09}\u{51FA}\u{73B0}\u{8FD0}\u{52A8}\u{4F2A}\u{5F71}\u{FF0C}\u{8F83}\u{9AD8}\u{5FC3}\u{7387}\u{7EC4} 62 \u{540D}\u{4E2D}\u{6709} 24 \u{540D}\u{FF08}38.7%\u{FF09}\u{3002}")
                    .font(.system(size: 12.5, design: en ? .serif : .default))
                    .lineSpacing(3.5)
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                chart.frame(width: 104, height: 96)
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(Color(white: 0.12))
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// The same figure on both pages.
    private var chart: some View {
        HStack(alignment: .bottom, spacing: 14) {
            bar(0.155, "15.5%")
            bar(0.387, "38.7%")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.black.opacity(0.5)).frame(height: 1) }
    }

    private func bar(_ value: CGFloat, _ label: String) -> some View {
        VStack(spacing: 3) {
            Text(verbatim: label).font(.system(size: 9, weight: .medium).monospacedDigit()).foregroundStyle(Color.black.opacity(0.7))
            Rectangle().fill(Color(white: 0.45)).frame(width: 26, height: 190 * value)
        }
    }
}

/// The two leaves of the mark, by themselves.
struct LeafMark: View {
    var body: some View {
        ZStack {
            Leaf(side: .original).fill(DuoleafTheme.original.opacity(0.9))
            Leaf(side: .translation).fill(DuoleafTheme.translation.opacity(0.85))
        }
        .aspectRatio(Leaf.ratio, contentMode: .fit)
        .accessibilityHidden(true)
    }
}
