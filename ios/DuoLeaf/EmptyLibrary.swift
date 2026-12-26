// The library before its first paper (iOS library, 2026-12-25: a file of its own).
import SwiftUI

/// No papers yet: the mark, one line on what the app does, one action.
struct EmptyLibrary: View {
    let importPDF: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image("BrandMark")
                .resizable()
                .frame(width: 112, height: 112)
                .shadow(color: .black.opacity(0.12), radius: 16, y: 6)
                .accessibilityHidden(true)
            VStack(spacing: 8) {
                Text("对照原文，精读论文").font(.title2.weight(.semibold)).multilineTextAlignment(.center)
                Text("译文排在原文的位置上，图表、公式和版式不变；点一段就能核对原文。")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            Button(action: importPDF) {
                Label("导入 PDF", systemImage: "plus").font(.headline).padding(.horizontal, 10).padding(.vertical, 4)
            }
            .pmProminentButton()
            .controlSize(.large)
            Text("也可以在别的 App 里用“分享 → 霜叶”打开 PDF。")
                .font(.footnote)
                .foregroundStyle(.tertiary)
                .multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: 420)
    }
}
