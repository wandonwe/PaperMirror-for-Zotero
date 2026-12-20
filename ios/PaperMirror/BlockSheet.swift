// TRACE 6.0 (iOS M4c, M5b): the card for a tapped paragraph — its translation
// and its original, the numbers marked in both so values can be checked at a
// glance; a deep explanation (the plugin's explainer), translating the
// paragraph again, copying. The page stays usable above the card.
import SwiftUI

struct BlockSheet: View {
    let block: TappedBlock
    @ObservedObject var state: ReaderState
    let explain: () -> Void
    let retranslate: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var asked = false
    @State private var retranslating = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let note = block.note {
                        Label(note, systemImage: "info.circle").font(.footnote).foregroundStyle(.secondary)
                    }
                    if !block.translation.isEmpty {
                        Passage(title: "译文", text: block.translation)
                    }
                    Passage(title: "原文", text: block.source)
                    if asked { explanation }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }
            .safeAreaInset(edge: .bottom) { actions }
            .navigationTitle(String(localized: "第 \(block.page) 页"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
        .presentationDetents([.height(260), .medium, .large])
        .modifier(BackgroundInteraction())
        .accessibilityIdentifier("blockSheet")
        .onChange(of: state.retranslated[block.id]) { ok in
            guard let ok else { return }
            retranslating = false
            if ok { dismiss() }
        }
    }

    private var actions: some View {
        HStack(spacing: 10) {
            Button {
                asked = true
                if state.explanations[block.id] == nil { explain() }
            } label: { Label("深度解析", systemImage: "sparkles") }
                .pmProminentButton()
                .accessibilityIdentifier("explainButton")
            Button {
                retranslating = true
                retranslate()
            } label: {
                if retranslating { ProgressView() } else { Label("重译此段", systemImage: "arrow.clockwise").lineLimit(1).minimumScaleFactor(0.8) }
            }
            .pmGlassButton()
            .disabled(retranslating || block.kind == .original)
            Menu {
                if !block.translation.isEmpty { Button { UIPasteboard.general.string = block.translation } label: { Label("拷贝译文", systemImage: "doc.on.doc") } }
                Button { UIPasteboard.general.string = block.source } label: { Label("拷贝原文", systemImage: "doc.on.doc") }
                if !block.translation.isEmpty {
                    Button { UIPasteboard.general.string = "\(block.translation)\n\n\(block.source)" } label: { Label("拷贝对照", systemImage: "text.badge.plus") }
                }
            } label: { Label("拷贝", systemImage: "doc.on.doc") }
                .pmGlassButton()
        }
        .controlSize(.regular)
        .lineLimit(1)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 20).padding(.vertical, 10)
        .frame(maxWidth: .infinity)
        .background(.bar)
    }

    @ViewBuilder private var explanation: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("深度解析", systemImage: "sparkles").font(.headline)
            switch state.explanations[block.id] {
            case nil:
                HStack(spacing: 8) { ProgressView(); Text("正在解析…").foregroundStyle(.secondary) }
            case let .failure(code)?:
                Label(String(localized: "没能解析（\(code)）"), systemImage: "exclamationmark.triangle").foregroundStyle(.red).font(.footnote)
            case let .success(sections)?:
                ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                    VStack(alignment: .leading, spacing: 4) {
                        if !section.label.isEmpty { Text(verbatim: section.label).font(.subheadline.weight(.semibold)) }
                        Text(verbatim: section.text).font(.callout).textSelection(.enabled)
                    }
                }
            }
        }
        .padding(14)
        .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// One passage: a small heading and the text, its numbers marked.
private struct Passage: View {
    let title: LocalizedStringKey
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary).textCase(.uppercase)
            Text(NumberMarks.marked(text)).font(.body).textSelection(.enabled)
        }
    }
}

/// M5b: numbers, percentages and ranges stand out, so a value in the translation can be matched with the original.
enum NumberMarks {
    static let pattern = try! NSRegularExpression(pattern: #"[-+±]?\d+(?:[.,]\d+)*(?:\s?[–—~-]\s?\d+(?:[.,]\d+)*)?(?:\s?[%‰])?"#)

    static func ranges(in text: String) -> [Range<String.Index>] {
        pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text) }
    }

    static func marked(_ text: String) -> AttributedString {
        var out = AttributedString()
        var at = text.startIndex
        for r in ranges(in: text) {
            out += AttributedString(String(text[at..<r.lowerBound]))
            var number = AttributedString(String(text[r]))
            number.font = .body.weight(.semibold).monospacedDigit()
            number.backgroundColor = Color.accentColor.opacity(0.14)
            out += number
            at = r.upperBound
        }
        out += AttributedString(String(text[at...]))
        return out
    }
}

/// The page above stays scrollable while the card is at its small and medium heights (iOS 16.4+).
private struct BackgroundInteraction: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationBackgroundInteraction(.enabled(upThrough: .medium))
        } else {
            content
        }
    }
}
