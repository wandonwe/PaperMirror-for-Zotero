// The library before its first paper: a page that shows what the app does, then a paper of one's own or the sample.
import SwiftUI

struct EmptyLibrary: View {
    let importPDF: () -> Void
    /// The sample paper, already translated: no PDF and no key needed.
    let openSample: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            VStack(spacing: 32) {
                if !typeSize.isAccessibilitySize { TurningPage().frame(maxWidth: 400) }
                VStack(spacing: 10) {
                    Text("对照原文，精读论文").font(.title.weight(.bold)).multilineTextAlignment(.center)
                    Text("译文排在原文的位置上，图表、公式和版式不变；点一段就能核对原文。")
                        .font(.body)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                VStack(spacing: 14) {
                    Button(action: importPDF) {
                        Text("导入 PDF").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4)
                    }
                    .pmProminentButton()
                    .controlSize(.large)
                    .accessibilityIdentifier("importButton")
                    Button(action: openSample) {
                        Text("体验示例医学论文").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4)
                    }
                    .pmGlassButton()
                    .controlSize(.large)
                    .accessibilityIdentifier("samplePaper")
                    Text("示例已附译文，不用密钥。").font(.footnote).foregroundStyle(.secondary)
                }
                .frame(maxWidth: 340)
            }
            .padding(.horizontal, 28)
            .padding(.vertical, 24)
            .frame(maxWidth: .infinity)
        }
        .modifier(Resting())
    }

    /// In the middle where there is room, to scroll where there is none.
    private struct Resting: ViewModifier {
        func body(content: Content) -> some View {
            if #available(iOS 17.0, *) { content.defaultScrollAnchor(.center).scrollBounceBehavior(.basedOnSize) } else { content }
        }
    }
}
