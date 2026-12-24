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
    /// iOS polish: the paper whose details are shown; papers looked up by themselves, if the reader chose so.
    @State private var detailed: DetailedPaper?
    @AppStorage(DocumentStore.autoMetricsKey) private var automaticMetrics = false
    /// M5c: the paper open in this window (each window its own, side by side on iPad).
    @State private var opened: URL?
    /// M5e: the library's order (the "…" menu), as Books and Files offer it.
    @AppStorage("PaperMirror.librarySort") private var sort = LibrarySort.recent.rawValue
    /// The papers have scrolled under the bar: the title goes (as in Books).
    @State private var scrolled = false
    /// Books-A: covers on a shelf (grid) or compact rows (list), from the "…" menu.
    @AppStorage("PaperMirror.libraryLayout") private var layout = LibraryLayout.grid.rawValue
    /// Books-A: the cover the open paper grew out of (the zoom transition goes back into it).
    @State private var openedFrom: String?
    @EnvironmentObject private var sync: LibrarySync
    @Namespace private var bookZoom
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Books-A: the paper to go on with, as Books' "Continue": the one read last, if it was read into or translated.
    private var continuing: URL? {
        guard query.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        let read = store.documents.compactMap { url in store.info(for: url).opened.map { (url, $0) } }
        guard let last = read.max(by: { $0.1 < $1.1 })?.0 else { return nil }
        let info = store.info(for: last)
        return info.lastPage > 1 || !info.translated.isEmpty ? last : nil
    }

    /// Covers beside one with its details keep an empty line for them, so the rows stay level.
    private var anyFacts: Bool { store.documents.contains { store.info(for: $0).metrics != nil } }

    private func open(_ url: URL, from source: String) {
        openedFrom = source
        opened = url
    }

    private var shown: [URL] {
        let q = query.trimmingCharacters(in: .whitespaces)
        let all = (LibrarySort(rawValue: sort) ?? .recent).order(store.documents, title: title)
        guard !q.isEmpty else { return all }
        return all.filter { title($0).localizedCaseInsensitiveContains(q) || $0.deletingPathExtension().lastPathComponent.localizedCaseInsensitiveContains(q) }
    }

    private func title(_ url: URL) -> String { store.info(for: url).title ?? url.deletingPathExtension().lastPathComponent }

    var body: some View {
        NavigationStack {
            Group {
                if store.documents.isEmpty {
                    EmptyLibrary { importing = true }
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if let hero = continuing {
                                    Button { open(hero, from: "hero:\(hero.lastPathComponent)") } label: {
                                        ContinueReadingCard(url: hero, info: store.info(for: hero))
                                            .pmZoomSource(id: "hero:\(hero.lastPathComponent)", in: bookZoom)
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityIdentifier("continueReading")
                                Text("全部论文").font(.headline).padding(.top, 4)
                            }
                            // Very large type has no room beside a second cover.
                            if LibraryLayout(rawValue: layout) == .list || typeSize.isAccessibilitySize {
                                LazyVStack(spacing: 0) {
                                    ForEach(shown, id: \.self) { url in
                                        ShelfRow(url: url, info: store.info(for: url), facts: store.metricsLine(for: url), open: { open(url, from: "row:\(url.lastPathComponent)") },
                                                 details: { detailed = DetailedPaper(url: url) }, delete: { deleting = url }, zoom: bookZoom)
                                        Divider().padding(.leading, 62)
                                    }
                                }
                            } else {
                                // Books-A: covers standing on one shelf line, two columns on a phone, more where there is room.
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 152, maximum: 210), spacing: 20)], alignment: .leading, spacing: 20) {
                                    ForEach(shown, id: \.self) { url in
                                        ShelfCell(url: url, info: store.info(for: url), facts: store.metricsLine(for: url) ?? (anyFacts ? " " : nil), open: { open(url, from: "cover:\(url.lastPathComponent)") },
                                                  details: { detailed = DetailedPaper(url: url) }, delete: { deleting = url }, zoom: bookZoom)
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, 20)
                        .padding(.vertical, 8)
                    }
                    .background(DuoleafTheme.groupedCanvas)
                    .modifier(ScrolledPast(scrolled: $scrolled))
                }
            }
            .searchable(text: $query, prompt: Text("搜索论文"))
            .navigationTitle("文库")
            // M5b: PDFs dragged in (from Files, in split view) join the library.
            .dropDestination(for: URL.self) { urls, _ in store.importAll(urls) }
            // M5e: after Apple's own apps (Notes, Books, Files on iOS 26): the large title alone at the top
            // with one "…" menu (order, settings); search at the bottom with the add button beside it.
            .modifier(LibraryToolbar(sort: $sort, layout: $layout, scrolled: scrolled, importPDF: { importing = true }, openSettings: { showSettings = true }))
            .sheet(isPresented: $showSettings) { SettingsView() }
            .sheet(item: $detailed) { PaperDetailsSheet(url: $0.url) }
            .task(id: automaticMetrics ? store.documents.count : -1) { if automaticMetrics { await store.lookUpAll() } }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf], allowsMultipleSelection: true) { result in
                if case let .success(urls) = result, urls.count > 1 {
                    store.importAll(urls)
                } else if case let .success(urls) = result, let url = urls.first, let target = store.open(importing: url) {
                    _ = store.takeOpened()
                    openedFrom = nil
                    opened = target
                }
            }
            .navigationDestination(isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } })) {
                if let url = opened { ReaderView(document: url).pmZoomDestination(id: openedFrom, in: bookZoom) }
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
                    openedFrom = nil
                    DispatchQueue.main.async { opened = paper }
                    return
                }
                if let target = store.open(importing: url) {
                    _ = store.takeOpened()
                    openedFrom = nil
                    opened = target
                }
            }
            .onAppear { if let waiting = store.takeOpened() { opened = waiting } }
            #if DEBUG
            // CI's screenshots: `-PMSettings` opens the settings, `-PMDetails <file>` a paper's details.
            .onAppear {
                let args = ProcessInfo.processInfo.arguments
                if args.contains("-PMSettings") { showSettings = true }
                if let i = args.firstIndex(of: "-PMDetails"), i + 1 < args.count, let url = store.documents.first(where: { $0.lastPathComponent == args[i + 1] }) {
                    detailed = DetailedPaper(url: url)
                }
            }
            #endif
            .onChange(of: store.opened) { waiting in if waiting != nil, let url = store.takeOpened() { opened = url } }
            .confirmationDialog("从文库删除这篇论文？", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("删除", role: .destructive) {
                    if let url = deleting { store.delete(url) }
                    deleting = nil
                }
            } message: {
                if sync.isOn { Text("这份副本和它的阅读记录会从你所有用 iCloud 同步的设备上删除；“文件”里的原件不受影响。") }
                else { Text("只删除 App 里的这份副本和它的阅读记录；“文件”里的原件不受影响。") }
            }
            .alert("无法导入", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
                Button("好") { store.lastError = nil }
            } message: { Text(store.lastError ?? "") }
        }
    }
}

/// iOS polish: a paper in the details sheet.
struct DetailedPaper: Identifiable {
    let url: URL
    var id: URL { url }
}

/// Books-A: covers on a shelf or compact rows.
enum LibraryLayout: String {
    case grid, list
}

/// M5e: how the library is ordered.
enum LibrarySort: String, CaseIterable {
    case recent, title

    /// The papers in this order (they come most recently read first).
    func order(_ papers: [URL], title: (URL) -> String) -> [URL] {
        switch self {
        case .recent: return papers
        case .title: return papers.sorted { title($0).localizedStandardCompare(title($1)) == .orderedAscending }
        }
    }
}

/// M5e: the library's bar. iOS 26 and later: "…" at the top trailing; at the bottom the search field and +,
/// as in Notes. Before: both buttons at the top trailing, search under the title.
/// M5f: as in Books, the large title sits on the same line as "…" and goes when the papers scroll under the bar.
private struct LibraryToolbar: ViewModifier {
    @Binding var sort: String
    @Binding var layout: String
    let scrolled: Bool
    let importPDF: () -> Void
    let openSettings: () -> Void

    private var more: some View {
        Menu {
            // Books-A: the shelf or compact rows, above the order (as in Books).
            Picker(selection: $layout) {
                Label("网格", systemImage: "square.grid.2x2").tag(LibraryLayout.grid.rawValue)
                Label("列表", systemImage: "list.bullet").tag(LibraryLayout.list.rawValue)
            } label: { Label("显示方式", systemImage: "square.grid.2x2") }
                .pickerStyle(.inline)
            Picker(selection: $sort) {
                Label("最近阅读", systemImage: "clock").tag(LibrarySort.recent.rawValue)
                Label("标题", systemImage: "textformat").tag(LibrarySort.title.rawValue)
            } label: { Label("排序方式", systemImage: "arrow.up.arrow.down") }
                .pickerStyle(.menu)
            Divider()
            Button(action: openSettings) { Label("设置", systemImage: "gearshape") }
        } label: { Image(systemName: "ellipsis") }
            .accessibilityLabel(Text("更多"))
            .accessibilityIdentifier("libraryMenu")
    }

    private var add: some View {
        Button(action: importPDF) { Image(systemName: "plus") }
            .accessibilityLabel(Text("导入 PDF"))
            .accessibilityIdentifier("importButton")
    }

    /// The title as Books draws it: large, on the same line as "…", gone once the papers scroll under the bar.
    /// Drawn as the bar's leading item (not the system's large title, which some iOS versions put on its own
    /// line under the buttons), without the glass a bar item would get.
    @available(iOS 26.0, *)
    private var title: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Text("文库")
                .font(.largeTitle.bold())
                .fixedSize()
                .opacity(scrolled ? 0 : 1)
                .animation(.easeInOut(duration: 0.2), value: scrolled)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("libraryTitle")
        }
        .sharedBackgroundVisibility(.hidden)
    }

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .title) { Text(verbatim: "") }
                    title
                    ToolbarItem(placement: .topBarTrailing) { more }
                    DefaultToolbarItem(kind: .search, placement: .bottomBar)
                    ToolbarSpacer(.fixed, placement: .bottomBar)
                    ToolbarItem(placement: .bottomBar) { add }
                }
        } else {
            content.toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    add
                    more
                }
            }
        }
    }
}

/// Whether a scroll view's content has moved up under the bar (iOS 18 and later; never before).
private struct ScrolledPast: ViewModifier {
    @Binding var scrolled: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 12 } action: { _, now in
                scrolled = now
            }
        } else {
            content
        }
    }
}

/// Books-A: what a paper's progress says in one short line: not read, how far read, or translated through.
enum ShelfProgress: Equatable {
    case unread
    case read(page: Int, translated: Int, of: Int)
    case translated

    init(_ info: PaperInfo) {
        if info.pages > 0, info.translated.count >= info.pages { self = .translated; return }
        guard info.opened != nil else { self = .unread; return }
        self = .read(page: min(max(info.lastPage, 1), max(info.pages, 1)), translated: info.translated.count, of: info.pages)
    }
}

/// The progress line under a cover: "读到 16/25", then a small ring and "已译 5/25"; "未读" or "已译完".
/// iOS audit: the ring (translated) stood beside a percentage (read) without a word on which was which.
struct ShelfProgressLabel: View {
    let progress: ShelfProgress

    private func at(_ page: Int, _ pages: Int) -> some View { Text("读到 \(page)/\(pages)").monospacedDigit().lineLimit(1) }

    private func done(_ translated: Int, _ pages: Int) -> some View {
        HStack(spacing: 4) {
            ZStack {
                Circle().stroke(Color.secondary.opacity(0.25), lineWidth: 2)
                Circle().trim(from: 0, to: Double(translated) / Double(max(pages, 1))).stroke(Color.accentColor, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
            }
            .frame(width: 11, height: 11)
            Text("已译 \(translated)/\(pages)").monospacedDigit().lineLimit(1)
        }
    }

    var body: some View {
        HStack(spacing: 5) {
            switch progress {
            case .unread:
                Text("未读")
            case let .read(page, translated, pages):
                if pages == 0 {
                    Text("已打开")
                } else if translated == 0 {
                    Text("读到 \(page)/\(pages)").monospacedDigit()
                } else {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 5) { at(page, pages); Text(verbatim: "·"); done(translated, pages) }
                        VStack(alignment: .leading, spacing: 2) { at(page, pages); done(translated, pages) }
                    }
                }
            case .translated:
                Image(systemName: "checkmark.circle.fill").foregroundStyle(DuoleafTheme.secondaryLeaf)
                Text("已译完")
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }
}

/// Share and delete, from the small … beside a paper (and its long press).
struct PaperMenu<Label: View>: View {
    let url: URL
    let details: () -> Void
    let delete: () -> Void
    @ViewBuilder let label: () -> Label

    var body: some View {
        Menu {
            Button(action: details) { SwiftUI.Label("论文信息", systemImage: "info.circle") }
            ShareLink(item: url) { SwiftUI.Label("分享", systemImage: "square.and.arrow.up") }
            Button(role: .destructive, action: delete) { SwiftUI.Label("删除", systemImage: "trash") }
        } label: { label() }
            .accessibilityLabel(Text("更多"))
    }
}

/// Books-A: one book on the shelf — the cover standing on the shelf line, two lines of title, its progress and ….
struct ShelfCell: View {
    let url: URL
    let info: PaperInfo
    /// Journal, year, citations, if looked up.
    let facts: String?
    let open: () -> Void
    let details: () -> Void
    let delete: () -> Void
    let zoom: Namespace.ID

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: open) {
                VStack(alignment: .leading, spacing: 8) {
                    // every cover in a box as tall as the tallest page, standing on its bottom edge
                    Color.clear
                        .aspectRatio(1 / 1.42, contentMode: .fit)
                        .overlay(alignment: .bottomLeading) {
                            BookCoverView(url: url).pmZoomSource(id: "cover:\(url.lastPathComponent)", in: zoom)
                        }
                    Text(info.title ?? url.deletingPathExtension().lastPathComponent)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(2, reservesSpace: true)
                        .multilineTextAlignment(.leading)
                    if let facts { FactsLine(text: facts, retracted: info.verified?.retracted ?? false) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .contextMenu {
                Button(action: details) { Label("论文信息", systemImage: "info.circle") }
                ShareLink(item: url) { Label("分享", systemImage: "square.and.arrow.up") }
                Button(role: .destructive, action: delete) { Label("删除", systemImage: "trash") }
            }
            .accessibilityIdentifier("paperCard")
            HStack {
                ShelfProgressLabel(progress: ShelfProgress(info))
                Spacer(minLength: 4)
                PaperMenu(url: url, details: details, delete: delete) {
                    Image(systemName: "ellipsis").font(.footnote.weight(.semibold)).foregroundStyle(.secondary).frame(width: 32, height: 24).contentShape(Rectangle())
                }
            }
        }
    }
}

/// Books-A: the compact row for long libraries — a small cover, the title, pages and progress, ….
struct ShelfRow: View {
    let url: URL
    let info: PaperInfo
    /// Journal, year, citations, if looked up.
    let facts: String?
    let open: () -> Void
    let details: () -> Void
    let delete: () -> Void
    let zoom: Namespace.ID

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            Button(action: open) {
                HStack(spacing: 14) {
                    BookCoverView(url: url, width: 44).pmZoomSource(id: "row:\(url.lastPathComponent)", in: zoom)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(info.title ?? url.deletingPathExtension().lastPathComponent)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        if let facts { FactsLine(text: facts, retracted: info.verified?.retracted ?? false) }
                        HStack(spacing: 6) {
                            if info.pages > 0 { Text("\(info.pages) 页") }
                            ShelfProgressLabel(progress: ShelfProgress(info))
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .contextMenu {
                Button(action: details) { Label("论文信息", systemImage: "info.circle") }
                ShareLink(item: url) { Label("分享", systemImage: "square.and.arrow.up") }
                Button(role: .destructive, action: delete) { Label("删除", systemImage: "trash") }
            }
            .accessibilityIdentifier("paperCard")
            PaperMenu(url: url, details: details, delete: delete) {
                Image(systemName: "ellipsis").font(.body.weight(.semibold)).foregroundStyle(.secondary).frame(width: 36, height: 36).contentShape(Rectangle())
            }
        }
        .padding(.vertical, 10)
    }
}

/// iOS polish: journal, year and citations in one quiet line; a retraction is said first, in red.
struct FactsLine: View {
    let text: String
    let retracted: Bool

    var body: some View {
        HStack(spacing: 4) {
            if retracted { Text("已撤稿").foregroundStyle(.red).fontWeight(.semibold) }
            Text(verbatim: text).foregroundStyle(.secondary)
        }
        .font(.caption)
        .lineLimit(1)
    }
}

/// Books-A, iOS polish: "Continue Reading" — the paper read last in one row: its cover, title, where the reader is, how much is translated.
struct ContinueReadingCard: View {
    let url: URL
    let info: PaperInfo

    private var at: Int { max(info.lastPage, 1) }
    private var read: Double { info.pages > 0 ? min(1, Double(at) / Double(info.pages)) : 0 }
    @Environment(\.dynamicTypeSize) private var typeSize

    private var hasTranslation: Bool { !info.translated.isEmpty && info.pages > 0 }
    private var label: some View { Text("继续阅读").foregroundStyle(Color.accentColor).fontWeight(.semibold) }
    @ViewBuilder private var pages: some View { if info.pages > 0 { Text("读到 \(at)/\(info.pages)").monospacedDigit() } }
    @ViewBuilder private var place: some View { label; if info.pages > 0 { Text(verbatim: "·"); pages } }
    private var translated: some View { Text("已译 \(info.translated.count)/\(info.pages)").monospacedDigit() }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            BookCoverView(url: url, width: 42)
            VStack(alignment: .leading, spacing: 4) {
                // iOS audit: in one line where it fits; else the translated part goes under the title, whole.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 4) { place; if hasTranslation, typeSize <= .xLarge { Text(verbatim: "·"); translated } }
                    HStack(spacing: 4) { place }
                    VStack(alignment: .leading, spacing: 2) { label; pages }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                Text(info.title ?? url.deletingPathExtension().lastPathComponent)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                if hasTranslation, typeSize > .xLarge { translated.font(.caption).foregroundStyle(.secondary) }
                ProgressView(value: read).tint(.accentColor).scaleEffect(x: 1, y: 0.75)
            }
            Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(DuoleafTheme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

extension View {
    /// Books-A: the cover a paper opens out of (iOS 18 and later).
    @ViewBuilder
    func pmZoomSource(id: String, in namespace: Namespace.ID) -> some View {
        if #available(iOS 18.0, *) {
            matchedTransitionSource(id: id, in: namespace)
        } else {
            self
        }
    }

    /// Books-A: the reader grows out of that cover and goes back into it (iOS 18 and later; no cover, no zoom).
    @ViewBuilder
    func pmZoomDestination(id: String?, in namespace: Namespace.ID) -> some View {
        if #available(iOS 18.0, *), let id {
            navigationTransition(.zoom(sourceID: id, in: namespace))
        } else {
            self
        }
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
            Text("也可以在别的 App 里用“分享 → 霜叶”打开 PDF。")
                .font(.footnote)
                .foregroundStyle(.tertiary)
                .multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: 420)
    }
}
