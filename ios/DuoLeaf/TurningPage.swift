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
                handle.position(x: edge, y: g.size.height * 0.56)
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
        .aspectRatio(1.16, contentMode: .fit)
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

    private func words(_ en: String, _ hans: String, _ hant: String, _ side: Leaf.Side) -> Text {
        Text(verbatim: side == .original ? en : traditional ? hant : hans)
    }

    /// Everything goes from edge to edge, so there are words on both sides wherever the two meet.
    private func page(_ side: Leaf.Side) -> some View {
        let design: Font.Design = side == .original ? .serif : .default
        return VStack(alignment: .leading, spacing: 10) {
            words("Heart Rate and Image Quality in Coronary CT", "\u{5FC3}\u{7387}\u{4E0E}\u{51A0}\u{72B6}\u{52A8}\u{8109} CT \u{56FE}\u{50CF}\u{8D28}\u{91CF}\u{FF1A}\u{793A}\u{4F8B}\u{7814}\u{7A76}", "\u{5FC3}\u{7387}\u{8207}\u{51A0}\u{72C0}\u{52D5}\u{8108} CT \u{5F71}\u{50CF}\u{54C1}\u{8CEA}\u{FF1A}\u{7BC4}\u{4F8B}\u{7814}\u{7A76}", side)
                .font(.system(size: 17, weight: .bold, design: design))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            LeafLabel(side: side).frame(maxWidth: .infinity, alignment: side == .original ? .leading : .trailing)
            words("At a low heart rate, 9 of 58 patients (15.5%) had a motion artifact, against 24 of 62 (38.7%) at a higher one. The dose was similar in both groups, and two physicians scored the images.",
                  "\u{4F4E}\u{5FC3}\u{7387}\u{7EC4} 58 \u{540D}\u{60A3}\u{8005}\u{4E2D}\u{6709} 9 \u{540D}\u{FF08}15.5%\u{FF09}\u{51FA}\u{73B0}\u{8FD0}\u{52A8}\u{4F2A}\u{5F71}\u{FF0C}\u{8F83}\u{9AD8}\u{5FC3}\u{7387}\u{7EC4} 62 \u{540D}\u{60A3}\u{8005}\u{4E2D}\u{6709} 24 \u{540D}\u{FF08}38.7%\u{FF09}\u{51FA}\u{73B0}\u{3002}\u{4E24}\u{7EC4}\u{7684}\u{8F90}\u{5C04}\u{5242}\u{91CF}\u{76F8}\u{8FD1}\u{FF0C}\u{56FE}\u{50CF}\u{7531}\u{4E24}\u{540D}\u{533B}\u{5E08}\u{72EC}\u{7ACB}\u{8BC4}\u{5206}\u{3002}",
                  "\u{4F4E}\u{5FC3}\u{7387}\u{7D44} 58 \u{540D}\u{60A3}\u{8005}\u{4E2D}\u{6709} 9 \u{540D}\u{FF08}15.5%\u{FF09}\u{51FA}\u{73FE}\u{904B}\u{52D5}\u{5047}\u{5F71}\u{FF0C}\u{8F03}\u{9AD8}\u{5FC3}\u{7387}\u{7D44} 62 \u{540D}\u{60A3}\u{8005}\u{4E2D}\u{6709} 24 \u{540D}\u{FF08}38.7%\u{FF09}\u{51FA}\u{73FE}\u{3002}\u{5169}\u{7D44}\u{7684}\u{8F3B}\u{5C04}\u{5291}\u{91CF}\u{76F8}\u{8FD1}\u{FF0C}\u{5F71}\u{50CF}\u{7531}\u{5169}\u{540D}\u{91AB}\u{5E2B}\u{7368}\u{7ACB}\u{8A55}\u{5206}\u{3002}", side)
                .font(.system(size: 13, design: design))
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .topLeading)
            Spacer(minLength: 0)
            chart(side).frame(height: 104)
        }
        .foregroundStyle(Color(white: 0.12))
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// The same figure on both pages; only its words change.
    private func chart(_ side: Leaf.Side) -> some View {
        HStack(alignment: .bottom, spacing: 0) {
            bar(0.155, "15.5%", words("Low rate", "\u{4F4E}\u{5FC3}\u{7387}", "\u{4F4E}\u{5FC3}\u{7387}", side))
            bar(0.387, "38.7%", words("Higher rate", "\u{8F83}\u{9AD8}\u{5FC3}\u{7387}", "\u{8F03}\u{9AD8}\u{5FC3}\u{7387}", side))
        }
    }

    private func bar(_ value: CGFloat, _ label: String, _ name: Text) -> some View {
        VStack(spacing: 0) {
            Text(verbatim: label).font(.system(size: 10, weight: .medium).monospacedDigit()).padding(.bottom, 3)
            Rectangle().fill(Color(white: 0.45)).frame(width: 34, height: 170 * value)
            Rectangle().fill(Color.black.opacity(0.5)).frame(height: 1)
            name.font(.system(size: 10)).padding(.top, 4)
        }
        .foregroundStyle(Color.black.opacity(0.7))
        .frame(maxWidth: .infinity)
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
