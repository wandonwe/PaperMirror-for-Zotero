// TRACE 6.0 (iOS M2a, M4d): the papers. Cards with the first page, the page
// count, how much is translated and when it was last read, most recent first;
// + imports a PDF from the Files app.
import SwiftUI
import UniformTypeIdentifiers

struct LibraryView: View {
    @EnvironmentObject private var store: DocumentStore
    @State private var importing = false
    @State private var showSettings = false
    @State private var query = ""
    @State private var deleting: URL?
    /// M5c: the paper open in this window (each window its own, side by side on iPad).
    @State private var opened: URL?

    private var shown: [URL] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return store.documents }
        return store.documents.filter { $0.deletingPathExtension().lastPathComponent.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        NavigationStack {
            Group {
                if store.documents.isEmpty {
                    EmptyLibrary { importing = true }
                } else {
                    ScrollView {
                        // M5b: one column on a phone, more where there is room (iPad, landscape).
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 320), spacing: 12)], spacing: 12) {
                            ForEach(shown, id: \.self) { url in
                                Button { opened = url } label: { PaperCard(url: url, info: store.info(for: url)) }
                                    .buttonStyle(.plain)
                                    .contextMenu {
                                        ShareLink(item: url) { Label("分享", systemImage: "square.and.arrow.up") }
                                        Button(role: .destructive) { deleting = url } label: { Label("删除", systemImage: "trash") }
                                    }
                                    .accessibilityIdentifier("paperCard")
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                    }
                    .background(Color(uiColor: .systemGroupedBackground))
                    .searchable(text: $query, prompt: Text("搜索论文"))
                }
            }
            .navigationTitle("文库")
            // M5b: PDFs dragged in (from Files, in split view) join the library.
            .dropDestination(for: URL.self) { urls, _ in store.importAll(urls) }
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("设置")
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { importing = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("导入 PDF")
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf], allowsMultipleSelection: false) { result in
                if case let .success(urls) = result, let url = urls.first, let target = store.open(importing: url) {
                    _ = store.takeOpened()
                    opened = target
                }
            }
            .navigationDestination(isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } })) {
                if let url = opened { ReaderView(document: url) }
            }
            // M5c: "Open in PaperMirror" opens in the window it came to; a paper waiting at launch, in the first window.
            .onOpenURL { url in
                // M5d: the Live Activity's link — pm-open://doc/<file>?page=<n> — opens the paper at that page.
                if url.scheme == "pm-open" {
                    let name = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                    guard let paper = store.documents.first(where: { $0.lastPathComponent == name }) else { return }
                    if let page = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "page" })?.value.flatMap(Int.init) {
                        store.notePage(paper, page: page)
                    }
                    opened = nil
                    DispatchQueue.main.async { opened = paper }
                    return
                }
                if let target = store.open(importing: url) {
                    _ = store.takeOpened()
                    opened = target
                }
            }
            .onAppear { if let waiting = store.takeOpened() { opened = waiting } }
            .onChange(of: store.opened) { waiting in if waiting != nil, let url = store.takeOpened() { opened = url } }
            .confirmationDialog("从文库删除这篇论文？", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("删除", role: .destructive) {
                    if let url = deleting { store.delete(url) }
                    deleting = nil
                }
            } message: { Text("只删除 App 里的这份副本和它的阅读记录；“文件”里的原件不受影响。") }
            .alert("无法导入", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
                Button("好") { store.lastError = nil }
            } message: { Text(store.lastError ?? "") }
        }
    }
}

/// One paper: its first page, title, pages, translation progress, last read.
struct PaperCard: View {
    let url: URL
    let info: PaperInfo

    private var progress: Double { info.pages > 0 ? min(1, Double(info.translated.count) / Double(info.pages)) : 0 }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            PaperThumbnail(url: url, width: 60)
            VStack(alignment: .leading, spacing: 6) {
                // M5b: the paper's own title when found, the file name under it.
                Text(info.title ?? url.deletingPathExtension().lastPathComponent)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                if info.title != nil {
                    Text(url.lastPathComponent).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                }
                HStack(spacing: 6) {
                    if info.pages > 0, info.lastPage > 1 { Text("读至第 \(info.lastPage) / \(info.pages) 页") }
                    else if info.pages > 0 { Text("\(info.pages) 页") }
                    if info.pages > 0, info.opened != nil { Text(verbatim: "·") }
                    if let opened = info.opened { Text(opened.formatted(.relative(presentation: .named))) }
                    if info.opened == nil { Text("未读") }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
                if info.translated.isEmpty {
                    Label("还没有翻译", systemImage: "character.bubble")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    VStack(alignment: .leading, spacing: 4) {
                        ProgressView(value: progress).tint(.accentColor)
                        Group {
                            if info.pages > 0 { Text("已译 \(info.translated.count) / \(info.pages) 页") } else { Text("已译 \(info.translated.count) 页") }
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).padding(.top, 4)
        }
        .padding(14)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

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
            Text("也可以在别的 App 里用“分享 → PaperMirror”打开 PDF。")
                .font(.footnote)
                .foregroundStyle(.tertiary)
                .multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: 420)
    }
}
