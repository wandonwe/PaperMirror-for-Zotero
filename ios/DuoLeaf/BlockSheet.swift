// TRACE 6.0 (iOS M4c, M5b): the card for a tapped paragraph — its original
// (in a serif) and its translation, the numbers marked in both so values can be
// checked at a glance, without scrolling (0.2); a deep explanation (the plugin's explainer), translating the
// paragraph again, copying. The page stays usable above the card.
import SwiftUI

struct BlockSheet: View {
    let block: TappedBlock
    @ObservedObject var state: ReaderState
    let explain: () -> Void
    let retranslate: () -> Void
    let pictures: FigurePictures
    let go: (FigureEntry) -> Void
    /// On iPad: a popover as high as its texts, else a sheet.
    var popover = false
    /// The figure looked at, in place of the paragraph's texts.
    @State private var figure: FigureEntry?
    /// Those of other pages the paragraph speaks of.
    private var spoken: [FigureEntry] { block.figures.compactMap { key in state.paperFigures.first { $0.key == key } } }
    @Environment(\.dismiss) private var dismiss
    @State private var asked = false
    @State private var retranslating = false
    /// Both texts of a usual paragraph fit at the smallest height; an explanation opens the card further.
    private static let small = PresentationDetent.height(310)
    @State private var detent = BlockSheet.small

    var body: some View {
        Group {
            if let figure {
                FigurePeek(figure: state.paperFigures.first { $0.key == figure.key } ?? figure, pictures: pictures, back: { withAnimation(.easeInOut(duration: 0.2)) { self.figure = nil } }, close: { dismiss() }) { figure in
                    dismiss()
                    go(figure)
                }
            } else { texts }
        }
        .frame(width: popover ? 420 : nil, height: popover ? height : nil)
        .presentationDetents([BlockSheet.small, .medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .modifier(PageStaysLive())
        .modifier(PaperSheet())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("blockSheet")
        .onAppear {
            asked = state.explanations[block.id] != nil
            #if DEBUG
            // CI: `-PMPeek` looks at the first figure the paragraph speaks of.
            if ProcessInfo.processInfo.arguments.contains("-PMPeek"), let first = spoken.first { (figure, detent) = (first, .medium) }
            #endif
        }
        .onChange(of: state.retranslated[block.id]) { ok in
            guard let ok else { return }
            retranslating = false
            if ok { dismiss() }
        }
    }

    /// Reckoned before it opens: a popover that changed its height on the way in went away again.
    private var height: CGFloat {
        if figure != nil { return 480 }
        if asked { return 580 }
        let texts = [block.source, block.translation, block.note ?? ""].filter { !$0.isEmpty }
        let lines = NSMutableParagraphStyle()
        lines.lineSpacing = 5
        let tall = texts.reduce(CGFloat(0)) { sum, text in
            let box = (text as NSString).boundingRect(with: CGSize(width: 372, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading],
                                                      attributes: [.font: UIFont.preferredFont(forTextStyle: .callout), .paragraphStyle: lines], context: nil)
            return sum + ceil(box.height) + 42 // its label and the space to the next
        }
        return min(580, tall + 84 + (spoken.isEmpty ? 0 : 46))
    }

    private var texts: some View {
        VStack(spacing: 0) {
            header
            if !spoken.isEmpty { figures }
            ScrollViewReader { place in
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        if let note = block.note {
                            Label(note, systemImage: "info.circle").font(.footnote).foregroundStyle(.secondary)
                        }
                        // First what the page does not show: the original of a translated paragraph, the translation
                        // of one that had no room.
                        if block.kind == .unfit { translation; original } else { original; translation }
                        if asked { explanation.id("explanation") }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 24)
                }
                .onChange(of: asked) { on in if on { show(place) } }
                .onChange(of: state.explanations[block.id]) { result in
                    guard result != nil else { return }
                    asked = true
                    show(place)
                }
            }
        }
    }

    /// "Fig. 2" on another page: looked at from here.
    private var figures: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(spoken) { figure in
                    let label = figure.label
                    Button {
                        withAnimation(.easeInOut(duration: 0.25)) {
                            self.figure = figure
                            if detent == BlockSheet.small { detent = .medium }
                        }
                    } label: { Label("查看 \(label)", systemImage: figure.isTable ? "tablecells" : "photo").font(.footnote.weight(.semibold)).lineLimit(1).fixedSize() }
                        .buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small).tint(.accentColor)
                        .accessibilityIdentifier("peek-\(figure.key)")
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 2)
            .padding(.bottom, 14)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func show(_ place: ScrollViewProxy) {
        withAnimation(.easeInOut(duration: 0.3)) { if detent == BlockSheet.small { detent = .medium } }
        // Once the card is higher and the section stands in it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { withAnimation { place.scrollTo("explanation", anchor: .top) } }
    }

    private var original: some View { Passage(side: .original, text: block.source, font: .system(.callout, design: .serif)) }
    @ViewBuilder private var translation: some View {
        if !block.translation.isEmpty { Passage(side: .translation, text: block.translation, font: .callout) }
    }

    /// The page and what can be done, on one line: the texts have the rest of the card.
    private var header: some View {
        HStack(spacing: 2) {
            Text("第 \(block.page) 页").font(.subheadline.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 8)
            Button {
                asked = true
                if state.explanations[block.id] == nil { explain() }
            } label: { Label("解析", systemImage: "sparkles").font(.subheadline.weight(.semibold)).lineLimit(1).fixedSize() }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .controlSize(.small)
                .tint(.accentColor)
                .accessibilityLabel(Text("深度解析"))
                .accessibilityIdentifier("explainButton")
                .padding(.trailing, 4)
            Button {
                retranslating = true
                retranslate()
            } label: { icon("arrow.clockwise").opacity(retranslating ? 0 : 1).overlay { if retranslating { ProgressView() } } }
                .disabled(retranslating || block.kind == .original)
                .accessibilityLabel(Text("重译此段"))
            Menu {
                if !block.translation.isEmpty { Button { UIPasteboard.general.string = block.translation } label: { Label("拷贝译文", systemImage: "doc.on.doc") } }
                Button { UIPasteboard.general.string = block.source } label: { Label("拷贝原文", systemImage: "doc.on.doc") }
                if !block.translation.isEmpty {
                    Button { UIPasteboard.general.string = "\(block.translation)\n\n\(block.source)" } label: { Label("拷贝对照", systemImage: "text.badge.plus") }
                }
            } label: { icon("doc.on.doc") }
                .accessibilityLabel(Text("拷贝"))
            Button { dismiss() } label: { icon("xmark") }
                .accessibilityLabel(Text("关闭"))
                .accessibilityIdentifier("closeBlock")
        }
        .foregroundStyle(.primary)
        .padding(.leading, 20)
        .padding(.trailing, 8)
        .padding(.top, 14)
        .padding(.bottom, 2)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func icon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.body.weight(.medium))
            .foregroundStyle(Color.secondary)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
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

/// One passage: whose words it is, and the text, its numbers marked.
private struct Passage: View {
    let side: Leaf.Side
    let text: String
    let font: Font

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            LeafLabel(side: side)
            Text(NumberMarks.marked(text, font: font)).font(font).lineSpacing(5).textSelection(.enabled)
        }
    }
}

/// M5b: numbers, percentages and ranges stand out, so a value in the translation can be matched with the original.
enum NumberMarks {
    static let pattern = try! NSRegularExpression(pattern: #"[-+±]?\d+(?:[.,]\d+)*(?:\s?[–—~-]\s?\d+(?:[.,]\d+)*)?(?:\s?[%‰])?"#)

    static func ranges(in text: String) -> [Range<String.Index>] {
        pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text) }
    }

    static func marked(_ text: String, font: Font = .body) -> AttributedString {
        var out = AttributedString()
        var at = text.startIndex
        for r in ranges(in: text) {
            out += AttributedString(String(text[at..<r.lowerBound]))
            var number = AttributedString(String(text[r]))
            number.font = font.weight(.semibold).monospacedDigit()
            number.backgroundColor = Color.accentColor.opacity(0.14)
            out += number
            at = r.upperBound
        }
        out += AttributedString(String(text[at...]))
        return out
    }
}
