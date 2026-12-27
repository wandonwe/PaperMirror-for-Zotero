// TRACE 6.0 (iOS M2a, M4d): the papers, most recent first; + imports a PDF from the Files app.
// This file holds the page's flow (import, open, details, delete) and its bar; what it shows is in
// LibraryHeader, PaperRow, PaperCard, PaperStatus, PaperMeta, ContinueReadingCard and EmptyLibrary.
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
    /// M5e: the library's order, as Books and Files offer it.
    @AppStorage("DuoLeaf.librarySort") private var sort = LibrarySort.recent.rawValue
    /// The papers have scrolled under the bar: the title goes (as in Books).
    @State private var scrolled = false
    /// Rows with whole titles (list), unless the reader chose covers (grid).
    @AppStorage("DuoLeaf.libraryLayout") private var layout = LibraryLayout.list.rawValue
    /// All papers or the favourites.
    @State private var column = LibraryColumn.all
    /// Books-A: the cover the open paper grew out of (the zoom transition goes back into it).
    @State private var openedFrom: String?
    @EnvironmentObject private var sync: LibrarySync
    @Namespace private var bookZoom
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var sizeClass

    /// Books-A: the paper to go on with, as Books' "Continue": the one read last of those read into or translated and
    /// not finished. The only paper of the library is in the list alone.
    private var continuing: URL? {
        guard column == .all, store.documents.count > 1, query.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        let read = store.documents.compactMap { url -> (URL, Date)? in
            let info = store.info(for: url)
            guard let opened = info.opened, info.isUnderWay else { return nil }
            return (url, opened)
        }
        return read.max { $0.1 < $1.1 }?.0
    }

    private func open(_ url: URL, from source: String) {
        openedFrom = source
        opened = url
    }

    private func paper(_ url: URL) -> ShelfPaper { ShelfPaper(url: url, info: store.info(for: url), title: title(url), meta: store.metaLine(for: url)) }

    private func actions(_ url: URL, from place: String) -> PaperActions {
        PaperActions(open: { open(url, from: "\(place):\(url.lastPathComponent)") }, star: { store.setStarred(url, $0) },
                     details: { detailed = DetailedPaper(url: url) },
                     delete: { deleting = url })
    }

    private var shown: [URL] {
        let q = query.trimmingCharacters(in: .whitespaces)
        let all = (LibrarySort(rawValue: sort) ?? .recent).order(store.documents.filter { column.holds(store.info(for: $0)) }, title: title)
        guard !q.isEmpty else { return all.filter { $0 != continuing } } // the paper on the card is not listed again
        return all.filter { title($0).localizedCaseInsensitiveContains(q) || store.info(for: $0).titleText?.localizedCaseInsensitiveContains(q) == true || $0.deletingPathExtension().lastPathComponent.localizedCaseInsensitiveContains(q) }
    }

    private func title(_ url: URL) -> String { store.title(of: url) }

    var body: some View {
        NavigationStack {
            Group {
                if store.documents.isEmpty {
                    EmptyLibrary(importPDF: { importing = true }, openSample: { store.openSample() })
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if let hero = continuing {
                                Button { open(hero, from: "hero:\(hero.lastPathComponent)") } label: {
                                    ContinueReadingCard(paper: paper(hero))
                                        .pmZoomSource(id: "hero:\(hero.lastPathComponent)", in: bookZoom)
                                }
                                .buttonStyle(.plain)
                                .contextMenu { PaperMenuItems(paper: paper(hero), actions: actions(hero, from: "hero")) }
                                .accessibilityIdentifier("continueReading")
                                .overlay(alignment: .topTrailing) { PaperMenu(paper: paper(hero), actions: actions(hero, from: "hero")).padding(4) }
                                .frame(maxWidth: 760) // on iPad a card, not a banner
                                .padding(.bottom, 6)
                            }
                            LibraryHeader(column: $column, sort: $sort, layout: $layout, onlyList: typeSize.isAccessibilitySize)
                            if shown.isEmpty {
                                Text(query.isEmpty ? column.empty : LibraryColumn.all.empty)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 40)
                            // Very large type has no room beside a second cover.
                            } else if LibraryLayout(rawValue: layout) != .grid || typeSize.isAccessibilitySize {
                                LazyVStack(spacing: 0) {
                                    ForEach(shown, id: \.self) { url in
                                        if url != shown.first { Divider().padding(.leading, PaperRow.coverWidth + 24) }
                                        PaperRow(paper: paper(url), actions: actions(url, from: "row"), zoom: bookZoom)
                                    }
                                }
                                .background(DuoleafTheme.cardSurface, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
                            } else {
                                // Two columns on a phone, more where there is room.
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: sizeClass == .regular ? 168 : 148, maximum: 220), spacing: sizeClass == .regular ? 32 : 24, alignment: .top)],
                                          alignment: .leading, spacing: 28) {
                                    ForEach(shown, id: \.self) { PaperCard(paper: paper($0), actions: actions($0, from: "cover"), zoom: bookZoom) }
                                }
                            }
                        }
                        .padding(.horizontal, sizeClass == .regular ? 36 : 20)
                        .padding(.vertical, 8)
                        .frame(maxWidth: 1180)
                        .frame(maxWidth: .infinity)
                    }
                    .background(DuoleafTheme.groupedCanvas)
                    .modifier(ScrolledPast(scrolled: $scrolled))
                    .searchable(text: $query, prompt: Text("搜索论文"))
                }
            }
            .background(DuoleafTheme.groupedCanvas)
            .navigationTitle("文库")
            // M5b: PDFs dragged in (from Files, in split view) join the library.
            .dropDestination(for: URL.self) { urls, _ in store.importAll(urls) }
            // M5e: after Apple's own apps (Notes, Books, Files on iOS 26): the large title alone at the top
            // with the settings; search at the bottom with the add button beside it.
            .modifier(LibraryToolbar(scrolled: scrolled && !store.documents.isEmpty, isEmpty: store.documents.isEmpty, importPDF: { importing = true }, openSettings: { showSettings = true }))
            .sheet(isPresented: $showSettings) { SettingsView() }
            .sheet(item: $detailed) { PaperDetailsSheet(url: $0.url) }
            // The length and the title of papers not opened yet.
            .task(id: store.documents) { await store.readFiles() }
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
            // M5c: "Open in DuoLeaf" opens in the window it came to; a paper waiting at launch, in the first window.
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
            // CI's screenshots: `-PMSettings` opens the settings, `-PMDemo` the sample paper, `-PMStarred` the favourites (with one paper in them), `-PMDetails <file>` a paper's details.
            .onAppear {
                let args = ProcessInfo.processInfo.arguments
                if args.contains("-PMSettings") { showSettings = true }
                if args.contains("-PMDemo") { store.openSample() }
                // A shelf in use: some papers read into and translated, one starred, one read through.
                if args.contains("-PMShelf") {
                    Task {
                        try? await Task.sleep(nanoseconds: 2_500_000_000)
                        for (i, url) in store.documents.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }).enumerated() {
                            let pages = max(1, store.info(for: url).pages)
                            if i % 4 != 3 { store.noteOpened(url); store.notePage(url, page: i % 4 == 1 ? pages : max(1, pages * (i + 2) / 7)) }
                            for n in 1...pages where i % 4 == 1 || (i % 4 < 3 && n <= pages * (i + 3) / 7) { store.noteTranslated(url, page: n) }
                            if i == 1 { store.setStarred(url, true) }
                        }
                    }
                }
                if args.contains("-PMStarred") {
                    if let first = store.documents.first { store.setStarred(first, true) }
                    column = .starred
                }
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

/// M5e: the library's bar. iOS 26 and later: the settings at the top trailing (order and layout stand beside "All Papers"); at the bottom the search field and +,
/// as in Notes. Before: both buttons at the top trailing, search under the title.
/// M5f: as in Books, the large title sits on the same line as the button and goes when the papers scroll under the bar.
private struct LibraryToolbar: ViewModifier {
    let scrolled: Bool
    /// Before the first paper: nothing to search, and the page itself has the import button.
    let isEmpty: Bool
    let importPDF: () -> Void
    let openSettings: () -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var settings: some View {
        Button(action: openSettings) { Image(systemName: "gearshape") }
            .tint(.secondary)
            .accessibilityLabel(Text("设置"))
            .accessibilityIdentifier("libraryMenu")
    }

    private var add: some View {
        Button(action: importPDF) { Image(systemName: "plus") }
            .accessibilityLabel(Text("导入 PDF"))
            .accessibilityIdentifier("importButton")
    }

    /// The title as Books draws it: large, on the same line as the settings, gone once the papers scroll under the bar.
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
                    // Under way, the large title is gone and a small one stands in the middle of the bar.
                    ToolbarItem(placement: .principal) {
                        Text("文库").font(.headline).opacity(scrolled ? 1 : 0).animation(.easeInOut(duration: 0.2), value: scrolled).accessibilityHidden(!scrolled)
                    }
                    title
                    // On iPad the system puts the search at the top too: + stands beside the settings, not alone at the bottom.
                    if sizeClass == .regular, !isEmpty { ToolbarItem(placement: .topBarTrailing) { add } }
                    ToolbarItem(placement: .topBarTrailing) { settings }
                    if sizeClass != .regular, !isEmpty {
                        DefaultToolbarItem(kind: .search, placement: .bottomBar)
                        ToolbarSpacer(.fixed, placement: .bottomBar)
                        ToolbarItem(placement: .bottomBar) { add }
                    }
                }
        } else {
            content.toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    if !isEmpty { add }
                    settings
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

