// DuoLeaf 0.2: finding words in the paper, in its original and in its translation (src/web/search.ts reads the text
// in memory: pages far from view too). The page above goes to what is tapped, marks it for a moment, and
// the way back is offered as after any jump.
import SwiftUI

struct SearchHit: Equatable, Identifiable {
    let id: Int
    let page: Int
    let fraction: Double
    let blockId: String
    let snippet: String
    /// Where the words are in the snippet (UTF-16).
    let marks: [NSRange]
    let inTranslation: Bool

    static func from(_ items: Any?) -> [SearchHit] {
        (items as? [[String: Any]] ?? []).enumerated().compactMap { i, m in
            guard let page = m["page"] as? Int, let block = m["blockId"] as? String, let snippet = m["snippet"] as? String else { return nil }
            let marks = (m["marks"] as? [[Int]] ?? []).filter { $0.count == 2 }.map { NSRange(location: $0[0], length: $0[1]) }
            return SearchHit(id: i, page: page, fraction: m["fraction"] as? Double ?? 0, blockId: block, snippet: snippet, marks: marks,
                             inTranslation: m["inTranslation"] as? Bool ?? false)
        }
    }

    /// The words found stand out.
    var marked: AttributedString {
        var out = AttributedString(snippet)
        for r in marks {
            guard let range = Range(r, in: snippet), let from = AttributedString.Index(range.lowerBound, within: out), let to = AttributedString.Index(range.upperBound, within: out) else { continue }
            out[from..<to].font = .callout.weight(.semibold)
            out[from..<to].foregroundColor = .accentColor
        }
        return out
    }
}

struct SearchFound: Equatable {
    var query = ""
    var hits: [SearchHit] = []
    var total = 0
    /// Translations of earlier sessions are still being read in.
    var reading = false
    /// Pages whose translation can be searched.
    var translated = 0
}

struct SearchSheet: View {
    @ObservedObject var state: ReaderState
    /// Kept while the sheet is closed.
    @Binding var words: String
    let find: (String) -> Void
    let go: (SearchHit) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var typing: Bool
    /// The one last gone to.
    @State private var chosen: Int?
    @State private var detent = PresentationDetent.medium

    private var asked: String { words.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// The answer to what stands in the field.
    private var found: SearchFound? { state.found?.query == asked ? state.found : nil }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField(text: $words, prompt: Text("搜索原文和译文")) { Text("搜索原文和译文") }
                        .focused($typing)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .accessibilityIdentifier("searchField")
                    if !words.isEmpty {
                        Button { words = ""; typing = true } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary).frame(width: 30, height: 40).contentShape(Rectangle()) }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Text("清除"))
                    }
                }
                .padding(.leading, 12)
                .padding(.trailing, 6)
                .frame(minHeight: 40)
                .background(Color(uiColor: .secondarySystemFill), in: Capsule())
                Button { dismiss() } label: { Image(systemName: "xmark").font(.body.weight(.medium)).foregroundStyle(Color.secondary).frame(width: 44, height: 44).contentShape(Rectangle()) }
                    .accessibilityLabel(Text("关闭"))
            }
            .padding(.leading, 16)
            .padding(.trailing, 6)
            .padding(.top, 18)
            .padding(.bottom, 6)
            results
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .modifier(PageStaysLive())
        .modifier(PaperSheet())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("searchSheet")
        .onAppear { if words.isEmpty { typing = true } }
        // Once the typing pauses.
        .task(id: words) {
            chosen = nil
            if !words.isEmpty { try? await Task.sleep(nanoseconds: 220_000_000) }
            if !Task.isCancelled { find(asked) }
        }
    }

    @ViewBuilder private var results: some View {
        if asked.isEmpty {
            hint(Text("中英文都能搜。还没翻译的页只能搜到原文。"))
        } else if let found, found.hits.isEmpty, !found.reading {
            hint(Text("没有找到“\(asked)”"))
        } else if let found, !found.hits.isEmpty {
            let total = found.total, pages = found.translated
            List {
                Section {
                    ForEach(found.hits) { hit in
                        Button {
                            typing = false
                            chosen = hit.id
                            detent = .medium
                            go(hit)
                        } label: { row(hit) }
                            .buttonStyle(.plain)
                            .listRowBackground(chosen == hit.id ? DuoleafTheme.accentShape.opacity(0.14) : Color.clear)
                    }
                } header: {
                    HStack(spacing: 6) {
                        Text("\(total) 处")
                        Text(verbatim: "·")
                        Text("译文可搜 \(pages) 页")
                        if found.reading { ProgressView().controlSize(.mini) }
                    }
                    .font(.footnote).textCase(nil)
                }
            }
            .listStyle(.plain)
            .scrollDismissesKeyboard(.immediately)
            .accessibilityIdentifier("searchResults")
        } else {
            VStack { ProgressView() }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func hint(_ text: Text) -> some View {
        text.font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            .padding(.horizontal, 32).padding(.top, 36).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private func row(_ hit: SearchHit) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(hit.marked)
                .font(hit.inTranslation ? .callout : .system(.callout, design: .serif))
                .lineLimit(3).multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(verbatim: "\(hit.page)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("第 \(hit.page) 页，\(hit.snippet)"))
        .accessibilityAddTraits(.isButton)
    }
}
