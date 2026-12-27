// TRACE 6.0 (iOS M2a): one paper. A WKWebView shows the reader page
// (Web/reader.html, PDF.js); the page and its scripts come from the app
// bundle and the PDF from the library, both through the pm: scheme.
import SwiftUI
import WebKit

struct ReaderView: View {
    let document: URL
    @EnvironmentObject private var store: DocumentStore
    @StateObject private var state = ReaderState()
    @State private var showSettings = false
    /// Books-C: the contents and the pages.
    @State private var contentsTab: ContentsSheet.Tab?
    /// 0.2: the search and its words, the figure looked at (after the contents have gone), the paper's figures as pictures.
    @State private var showSearch = false
    @State private var words = ""
    @State private var peeked: FigureEntry?
    @State private var peekNext: FigureEntry?
    @State private var figurePictures: FigurePictures?
    /// Books-B: the paper's colour, its sheet, and the room the bars take over the page.
    @AppStorage(PaperTheme.key) private var theme = PaperTheme.original.rawValue
    @State private var showLook = false
    /// iOS polish: the pages without their printed margins (not beside the printed leaf, which has them).
    @AppStorage("DuoLeaf.fitText") private var fitText = true
    private var fits: Bool { fitText && !spread }
    /// Reading view: the paper as text in one column instead of its printed pages. What was chosen last is how the
    /// next paper opens; a look at the printed page from a paragraph changes only this paper.
    @AppStorage(ReadingView.key) private var savedView = ReadingView.page.rawValue
    @State private var asText = UserDefaults.standard.string(forKey: ReadingView.key) == ReadingView.text.rawValue
    /// The text's size: the reader's system size for body text, and what was added to it here.
    @AppStorage(ReadingView.sizeKey) private var addedSize = 0
    @ScaledMetric(relativeTo: .body) private var bodySize: CGFloat = 17
    private var textSize: Int { ReadingView.size(body: bodySize, added: addedSize) }
    private var deskColor: UIColor { asText ? paper.sheetColor : paper.deskColor }
    private func tellLook() { state.look(paper: paper, insets: insets, fit: fits, asText: asText, textSize: textSize, beside: spread) }
    private func show(asText on: Bool) {
        guard on != asText else { return }
        savedView = (on ? ReadingView.text : .page).rawValue
        asText = on
        js("DuoLeafReader.setView('\(on ? "text" : "page")')")
    }
    @State private var insets = BarInsets()
    /// What the system's bar at the side takes now.
    @State private var safeTrailing: CGFloat = 0
    /// 0.2: the quiet paper by night.
    @AppStorage(PaperTheme.autoQuietKey) private var autoQuiet = true
    @Environment(\.colorScheme) private var system
    private var paper: PaperTheme { .shown(saved: theme, night: system == .dark, autoQuiet: autoQuiet) }
    /// Said once, after the first translated page: what a tap and a hold on a paragraph do.
    @AppStorage("DuoLeaf.seenGestureHint") private var seenGestures = false
    @State private var hinting = false
    /// Reading down (or a tap beside the text) puts every bar away; an open book keeps its own.
    private var immersed: Bool { state.chromeHidden && !spread && state.pages > 0 }
    /// A new value reloads the page, which then reads the saved settings.
    @State private var reload = UUID()
    /// M4d: every page as the PDF draws it (the translations hidden).
    @State private var original = false
    @State private var jumping = false
    @State private var jumpTo = 1.0
    /// M5b: the status line swiped away (until it changes).
    @State private var dismissedLine: String?
    @State private var quiet = false
    @Namespace private var glass
    @Environment(\.scenePhase) private var scenePhase
    /// M5c: the open book — the window's width and the device's fold, if any.
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var width: CGFloat = 0
    @State private var fold: ClosedRange<CGFloat>?
    /// There is room for the two leaves; the reader may put the printed one away for a larger page.
    private var roomForTwo: Bool { SpreadLayout.isSpread(width: width, regular: sizeClass == .regular) }
    @State private var forceSingleOnPad = ReaderView.startsSingle
    private var spread: Bool { roomForTwo && !forceSingleOnPad }
    private var split: SpreadLayout.Split { SpreadLayout.split(width: width, fold: fold) }
    private static var startsSingle: Bool {
        #if DEBUG
        // CI's screenshots: `-PMSingleLeaf` opens the paper with the printed leaf put away.
        return ProcessInfo.processInfo.arguments.contains("-PMSingleLeaf")
        #else
        return false
        #endif
    }

    /// iOS audit: named after the paper and the language, each export in a folder of its own.
    private func export() {
        let name = ExportedFile.name(paper: document.deletingPathExtension().lastPathComponent, language: TranslationSettings().targetLanguage)
        ExportedFile.tidy()
        js("DuoLeafReader.exportPdf(\(Self.quoted(name)), \(Self.quoted(ExportedFile.folder())))")
    }

    private func js(_ script: String) { state.webView?.evaluateJavaScript(script) }

    /// Books-C: straight to a page (from the slider, the contents or the pages); a longer jump leaves a way back.
    private func jump(to page: Int, fraction: Double = 0) { state.jump(to: page, fraction: fraction) }

    /// To a figure's page, from its picture.
    private func go(_ figure: FigureEntry) { jump(to: figure.page, fraction: figure.fraction) }
    private func openContents(_ tab: ContentsSheet.Tab = .contents) {
        js("DuoLeafReader.readSaved()")
        contentsTab = tab
    }
    private var drawn: FigurePictures { figurePictures ?? FigurePictures(url: document) }

    /// The page (or the open book) with the controls over it.
    private var leaves: some View {
        ReaderWebView(document: document, state: state, fit: fitText && sizeClass != .regular, paper: paper, asText: asText, textSize: textSize)
            .id(reload)
            // iPhone Duo: with the bar at the side put away, the page keeps its width (it would be laid out anew
            // each time the bars go and come).
            .padding(.trailing, immersed ? max(0, insets.trailing - safeTrailing) : spread ? max(0, split.trailing - split.page) : 0)
            // Books-B: the page has the whole screen, always; the bars float over it.
            .ignoresSafeArea(edges: [.top, .bottom])
            .overlay { if state.pages > 0, !state.chromeHidden { EdgeFade(desk: deskColor, height: insets.top + 10) } }
            // iOS polish: reading with the bars away, the text fades out under the camera instead of running through it.
            .overlay { if immersed { EdgeFade(desk: deskColor, height: Self.cameraHeight) } }
            // The controls belong to the translated pages (on the trailing leaf in a spread).
            // What floats is drawn for the paper under it, light or dark, whatever the system shows.
            .overlay(alignment: .top) { status.environment(\.colorScheme, paper.scheme) }
            // Nothing is drawn yet: said so, and no button for a page that is not there.
            .overlay { if state.rendered == 0, !state.openFailed { OpeningPaper().environment(\.colorScheme, paper.scheme) } }
            .overlay(alignment: .bottom) { if state.pages > 0, state.rendered > 0 { bottomBar.environment(\.colorScheme, paper.scheme) } }
            // M5c: the printed leaf and the spine on the leading side when there is room; the reader itself stays.
            .safeAreaInset(edge: .leading, spacing: 0) {
                if spread, state.pages > 0 {
                    HStack(spacing: 0) {
                        OriginalPane(document: document, page: state.position.page, fraction: state.position.fraction, bars: insets, paper: paper,
                                     marked: state.tapped?.mark ?? state.flashed, figures: state.figures, link: state.leafLink, placed: { state.leafPlaced() }) { page, fraction in
                            js("DuoLeafReader.moveWithLeaf(\(page), \(fraction))")
                        }
                            .overlay { if paper != .original, paper != .quiet { paper.tintColor.blendMode(.multiply).allowsHitTesting(false) } }
                            .overlay { if !state.chromeHidden { EdgeFade(desk: paper.deskColor, height: insets.top + 10) } }
                            // Where the fold is not in the middle, its page keeps to the spine.
                            .frame(width: split.page)
                            .frame(width: split.leading, alignment: .trailing)
                        Spine(width: split.spine)
                    }
                    .ignoresSafeArea(edges: [.top, .bottom])
                    .transition(.move(edge: .leading).combined(with: .opacity))
                }
            }
            .background(FoldReader(fold: $fold, width: $width))
            .background(GeometryReader { g in
                Color.clear
                    .onAppear { follow(g) }
                    .onChange(of: g.size.width) { _ in follow(g) }
                    .onChange(of: g.safeAreaInsets.top) { _ in follow(g) }
                    .onChange(of: g.safeAreaInsets.trailing) { _ in follow(g) }
            })
            // The desk goes on under the bars at the top and at the side (white strips on iPhone Duo and iPad).
            .background(Color(uiColor: deskColor).ignoresSafeArea())
            .onChange(of: insets) { _ in tellLook() }
            .onChange(of: paper) { _ in tellLook() }
            .onChange(of: fits) { _ in tellLook() }
            .onChange(of: spread) { on in
                // The original is on the leaf beside it now.
                if on { original = false }
                tellLook()
            }
            .onChange(of: textSize) { _ in tellLook() }
            .onChange(of: asText) { _ in tellLook() }
            // "On the page" under a paragraph, or a paper whose text could not be read.
            .onChange(of: state.viewShown) { shown in if let shown { asText = shown == .text; state.viewShown = nil } }
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbarColorScheme(paper.scheme, for: .navigationBar)
            .toolbar(immersed ? .hidden : .visible, for: .navigationBar)
            .statusBarHidden(immersed)
            .animation(.easeInOut(duration: 0.3), value: spread)
    }

    /// … with its title, its toolbar and the sheets.
    private var framed: some View {
        leaves
            .onChange(of: [spread, fold != nil]) { now in state.layout = now[0] ? (now[1] ? "spread-fold" : "spread") : "single" }
            .navigationTitle(state.title ?? document.deletingPathExtension().lastPathComponent)
            .navigationBarTitleDisplayMode(.inline)
            // M5e: the page's state sits under the title (ring and one line), not over the paper.
            .toolbar {
                ToolbarItem(placement: .principal) {
                    ReaderTitle(title: state.title ?? document.deletingPathExtension().lastPathComponent,
                                ring: inTitle ? state.ring : nil, line: inTitle ? state.progressLine : nil, width: titleWidth)
                        .id(titleWidth)
                        .environment(\.colorScheme, paper.scheme)
                }
            }
            // M5b/c: reading down tucks the app's controls away (the bar becomes a small capsule). Books-B: the
            // navigation bar too — the page no longer moves with it (BarInsets); in an open book it stays.
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    // On a phone three buttons leave the title its room: this one is in the menu (and under "Aa").
                    if sizeClass == .regular {
                        Button { show(asText: !asText) } label: { Image(systemName: asText ? "doc.richtext" : "doc.plaintext") }
                            .disabled(state.pages == 0)
                            .accessibilityLabel(asText ? Text("看版面") : Text("看正文"))
                            .accessibilityIdentifier("viewToggle")
                    }
                    Button { showSearch = true } label: { Image(systemName: "magnifyingglass") }
                        .disabled(state.pages == 0)
                        .accessibilityLabel(Text("在论文里搜索"))
                        .accessibilityIdentifier("searchButton")
                    Button { openContents() } label: { Image(systemName: "list.bullet") }
                        .disabled(state.pages == 0)
                        .accessibilityLabel(Text("目录与页面"))
                        .accessibilityIdentifier("contentsButton")
                    Menu {
                        if sizeClass != .regular {
                            Button { show(asText: !asText) } label: {
                                if asText { Label("看版面", systemImage: "doc.richtext") } else { Label("看正文", systemImage: "doc.plaintext") }
                            }
                            .disabled(state.pages == 0)
                            .accessibilityIdentifier("viewToggle")
                            Divider()
                        }
                        // M5d: the whole paper, followed by a Live Activity (Lock Screen, Dynamic Island).
                        if state.wholeRunning {
                            Button { js("DuoLeafReader.stopWhole()") } label: { Label("停止翻译全文", systemImage: "stop.circle") }
                        } else {
                            Button { js("DuoLeafReader.translateWhole()") } label: { Label("一次译完全文", systemImage: "book.closed") }
                                .disabled(state.pages == 0)
                        }
                        if asked, whileReading {
                            Button {
                                store.noteFollows(document, false)
                                js("DuoLeafReader.follow(false)")
                            } label: { Label("停止边读边译", systemImage: "pause.circle") }
                        }
                        Button { export() } label: { Label("导出译文 PDF", systemImage: "square.and.arrow.up") }
                            .disabled(state.translatedPages.isEmpty && store.info(for: document).translated.isEmpty)
                        Button { showSettings = true } label: { Label("设置", systemImage: "gearshape") }
                    } label: { Image(systemName: "ellipsis") }
                        .accessibilityLabel(Text("更多"))
                }
            }
            // M5a: the page reloads (to read the new settings) once, when they are closed and only if they changed, and comes back to the same page.
            .sheet(isPresented: $showSettings) {
                SettingsView { changed in
                    guard changed else { return }
                    state.prepareReload()
                    original = false
                    reload = UUID()
                }
            }
            .sheet(isPresented: $showLook) { LookSheet(theme: $theme, autoQuiet: $autoQuiet, fitText: $fitText, canFit: !spread,
                                                            asText: Binding(get: { asText }, set: { show(asText: $0) }), addedSize: $addedSize) }
            .sheet(item: $contentsTab, onDismiss: { if let next = peekNext { peekNext = nil; peeked = next } }) { tab in
                ContentsSheet(document: document, pages: state.pages, page: state.page, state: state, translated: store.info(for: document).translated,
                              figurePictures: drawn, tab: tab,
                              outlined: { found in
                                  let entries = found.map { ["title": $0.title, "page": $0.page] as [String: Any] }
                                  if let data = try? JSONSerialization.data(withJSONObject: entries) { js("DuoLeafReader.setOutline(\(String(decoding: data, as: UTF8.self)))") }
                              },
                              go: { page, fraction in jump(to: page, fraction: fraction) }, show: { peekNext = $0 })
            }
            #if DEBUG
            // CI (Books-C): `-PMContentsTest` jumps to the last page once the contents are known, then shows them.
            .onChange(of: state.contents != nil) { found in
                guard found, ProcessInfo.processInfo.arguments.contains("-PMContentsTest") else { return }
                jump(to: state.pages)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { openContents() }
            }
            #endif
            // M5a: the page asked for the settings (NativeBridge ui.openSettings), or the line says a key is missing.
            .onChange(of: state.requestSettings) { asked in
                if asked { showSettings = true; state.requestSettings = false }
            }
            // M4c/M5b: a tapped paragraph's card; the page shows its original in place meanwhile.
            .sheet(item: $state.tapped, onDismiss: { js("DuoLeafReader.unpeek()") }) { block in
                BlockSheet(block: block, state: state,
                           explain: { js("DuoLeafReader.explain(\(block.page), \(Self.quoted(block.id)))") },
                           retranslate: { js("DuoLeafReader.retranslate(\(block.page), \(Self.quoted(block.id)))") },
                           pictures: drawn, go: go)
            }
            // M5b: the translated PDF, to share or save.
            .sheet(item: $state.exported) { file in ShareSheet(items: [file.url]) }
            // iOS audit: not the whole paper: said before it is passed on.
            .confirmationDialog("译文不完整", isPresented: Binding(get: { state.partial != nil }, set: { if !$0 { state.partial = nil } }), titleVisibility: .visible, presenting: state.partial) { part in
                Button("仍然导出") { state.exported = ExportedFile(url: part.url) }
                Button("先翻译全文") { js("DuoLeafReader.translateWhole()") }
            } message: { part in Text("有 \(part.pages) 页译文，全文共 \(part.total) 页；其余页保留原文。") }
    }

    /// … and what is looked for in the paper, or at (0.2).
    private var searched: some View {
        framed
            .sheet(isPresented: $showSearch) {
                SearchSheet(state: state, words: $words, find: { js("DuoLeafReader.search(\(Self.quoted($0)))") }) { hit in
                    jump(to: hit.page, fraction: hit.fraction)
                    js("DuoLeafReader.flash(\(hit.page), \(Self.quoted(hit.blockId)))")
                }
                .onAppear { js("DuoLeafReader.readSaved()") }
            }
            .sheet(item: $peeked) { figure in
                // Its translation may come while it is looked at.
                FigurePeekSheet(figure: state.paperFigures.first { $0.key == figure.key } ?? figure, pictures: drawn, go: go)
                    .onAppear { js("DuoLeafReader.readSaved()") }
            }
            #if DEBUG
            // CI (0.2): `-PMSearch <words>` searches and goes to the last place found; `-PMFigures` lists the figures,
            // `-PMFigure <key>` looks at one.
            .onChange(of: state.paperFigures.isEmpty) { none in
                let args = ProcessInfo.processInfo.arguments
                guard !none else { return }
                if args.contains("-PMFigures") { openContents(.figures) }
                if let i = args.firstIndex(of: "-PMFigure"), i + 1 < args.count { peeked = state.paperFigures.first { $0.key == args[i + 1] } }
                if let i = args.firstIndex(of: "-PMSearch"), i + 1 < args.count {
                    words = args[i + 1]
                    showSearch = true
                }
            }
            .onChange(of: state.found) { found in
                guard ProcessInfo.processInfo.arguments.contains("-PMSearch"), let found, !found.reading, let hit = found.hits.last, state.tests["searched"] == nil else { return }
                state.tests["searched"] = ["query": found.query, "total": found.total, "translated": found.translated, "page": hit.page, "inTranslation": found.hits.filter(\.inTranslation).count]
                jump(to: hit.page, fraction: hit.fraction)
                js("DuoLeafReader.flash(\(hit.page), \(Self.quoted(hit.blockId)))")
            }
            #endif
    }

    var body: some View {
        searched
            .animation(.easeInOut(duration: 0.25), value: state.progressLine)
            .animation(.easeInOut(duration: 0.25), value: state.error)
            .animation(.easeInOut(duration: 0.25), value: hinting)
            .animation(.spring(response: 0.35, dampingFraction: 0.85), value: jumping)
            .animation(.spring(response: 0.35, dampingFraction: 0.85), value: state.chromeHidden)
            .animation(.spring(response: 0.35, dampingFraction: 0.85), value: state.jumpBack)
            .animation(.spring(response: 0.35, dampingFraction: 0.85), value: mainAction)
            .onDisappear { store.endReading(document) }
            .onChange(of: state.cacheDir) { dir in if let dir { store.noteCacheDir(document, dir) } }
            .onChange(of: state.pages) { pages in store.noteOpened(document, pages: pages) }
            // The paper was asked for before: on from here, once it is where the reader left it.
            .onChange(of: state.rendered > 0) { shown in
                guard shown else { return }
                if asked, whileReading { js("DuoLeafReader.follow(true)") }
                #if DEBUG
                // CI: `-PMAskPaper` presses "Translate this paper".
                if ProcessInfo.processInfo.arguments.contains("-PMAskPaper") { act(.paper) }
                #endif
            }
            .onChange(of: state.wholePages) { pages in pages.forEach { store.noteTranslated(document, page: $0.key, whole: $0.value) } }
            .onChange(of: state.page) { page in if state.pages > 0 { store.notePage(document, page: page) } }
            .onChange(of: state.title) { title in if let title { store.noteTitle(document, title: title) } }
            // Read with understanding once: how to look closer.
            .onChange(of: state.translatedPages.isEmpty) { none in
                guard !none, !seenGestures else { return }
                seenGestures = true
                hinting = true
            }
            .onChange(of: original) { on in js("DuoLeafReader.showOriginal(\(on))") }
            .onChange(of: scenePhase) { phase in
                // M5d: the whole paper's page under way may finish in the background; the activity says when it paused.
                // M5f: the page under way too (about 30 s to finish it).
                if phase == .background { LiveActivityController.shared.didEnterBackground() }
                if phase == .active { LiveActivityController.shared.didBecomeActive() }
            }
            .onAppear {
                store.beginReading(document)
                if figurePictures == nil { figurePictures = FigurePictures(url: document) }
                state.documentFile = document.lastPathComponent
                store.noteOpened(document)
                // M5b: back to the page last read.
                let last = store.info(for: document).lastPage
                if last > 1, state.resumePage == nil { state.resumePage = last }
                #if DEBUG
                // CI's screenshots: `-PMPage <n>` opens the paper there.
                let args = ProcessInfo.processInfo.arguments
                if let i = args.firstIndex(of: "-PMPage"), i + 1 < args.count, let page = Int(args[i + 1]) { state.resumePage = page }
                #endif
            }
    }

    private func follow(_ g: GeometryProxy) {
        safeTrailing = g.safeAreaInsets.trailing
        insets = insets.following(width: g.size.width + g.safeAreaInsets.leading + g.safeAreaInsets.trailing, safeTop: g.safeAreaInsets.top,
                                  safeBottom: g.safeAreaInsets.bottom, safeTrailing: g.safeAreaInsets.trailing, barsHidden: state.chromeHidden)
        #if DEBUG
        let e = g.safeAreaInsets
        state.tests["geometry"] = ["width": Int(g.size.width), "height": Int(g.size.height), "safe": [Int(e.top), Int(e.leading), Int(e.bottom), Int(e.trailing)],
                                   "regular": sizeClass == .regular, "fold": fold.map { [Int($0.lowerBound), Int($0.upperBound)] } ?? []]
        #endif
    }

    /// The one action of the bar at the foot. "Translate this paper" is asked once; after that the button is gone,
    /// and comes back only where something did not come.
    enum MainAction: Equatable {
        case paper
        /// Translate While Reading is off: page by page.
        case page
        /// The page once more, or so many of its paragraphs.
        case retryPage
        case retryMissing(Int)
    }

    /// `asked`: the paper is being translated as it is read. `capsule`: the capsule at the top offers its own button.
    static func mainAction(ring: RingState?, missing: Int, whileReading: Bool, asked: Bool, capsule: Bool) -> MainAction? {
        switch ring {
        case nil: return !whileReading ? .page : asked ? nil : .paper
        case .failed("NO_TEXT_LAYER")?: return nil
        case .failed?: return capsule ? nil : .retryPage
        case .partial?: return missing > 0 ? .retryMissing(missing) : nil
        default: return nil
        }
    }

    /// The page in view shows its translation (or would, with the original switched off).
    private var hasTranslation: Bool { state.translatedPages.contains(state.page) }
    /// The title's room between the back button and the three at the other side.
    private var titleWidth: CGFloat { insets.width > 0 ? sizeClass == .regular ? min(520, max(120, insets.width - 440)) : min(520, max(120, insets.width - 252)) : 150 }
    private var whileReading: Bool { TranslationSettings().translateWhileReading }
    private var asked: Bool { store.info(for: document).follows }
    /// The capsule stands at the top with a button of its own.
    private var capsuleActs: Bool { !inTitle && state.ring?.action != nil && state.progressLine != dismissedLine }
    private var mainAction: MainAction? {
        Self.mainAction(ring: state.ring, missing: state.missing, whileReading: whileReading, asked: asked, capsule: capsuleActs)
    }

    private func act(_ action: MainAction) {
        original = false
        switch action {
        case .paper:
            store.noteFollows(document, true)
            js("DuoLeafReader.translate()")
        case .page: js("DuoLeafReader.translate()")
        case .retryPage: js("DuoLeafReader.translate(\(state.page))")
        case .retryMissing:
            state.retrying = state.page
            js("DuoLeafReader.retryMissing(\(state.page))")
        }
    }

    @ViewBuilder private func actionButton(_ action: MainAction) -> some View {
        let again = state.retrying == state.page
        Button { act(action) } label: {
            // iOS audit: the page number stays whole; where there is no room the button says less.
            ViewThatFits(in: .horizontal) {
                Label { Self.words(action) } icon: { Image(systemName: Self.symbol(action)) }
                Self.words(action)
                Self.short(action)
            }
            .lineLimit(1)
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 4)
        }
        .pmProminentButton()
        .controlSize(.large)
        .disabled(state.viewBusy || again)
        .accessibilityLabel(Self.words(action))
        .accessibilityIdentifier("translateButton")
        .pmGlassID("bar", in: glass)
        .transition(.opacity)
    }

    private static func words(_ action: MainAction) -> Text {
        switch action {
        case .paper: return Text("翻译这篇")
        case .page: return Text("翻译本页")
        case .retryPage: return Text("重试")
        case .retryMissing(let count): return Text("重试 \(count) 段")
        }
    }
    private static func short(_ action: MainAction) -> Text {
        switch action {
        case .paper, .page: return Text("翻译")
        case .retryPage, .retryMissing: return Text("重试")
        }
    }
    private static func symbol(_ action: MainAction) -> String {
        switch action {
        case .paper, .page: return "character.bubble.fill"
        case .retryPage, .retryMissing: return "arrow.clockwise"
        }
    }

    /// The status bar's and the camera's height (0 on a phone without a cut-out in this orientation).
    static var cameraHeight: CGFloat {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.safeAreaInsets.top ?? 0
    }

    static func quoted(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        return String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
    }

    /// M5e: the state goes under the title unless it calls for an action (then the capsule with its button).
    private var inTitle: Bool { RingState.belongsInTitle(error: state.error, ring: state.ring) }

    /// M5b: the status capsule — only for a state that asks something of the reader (settings, retry) or a page error.
    @ViewBuilder private var status: some View {
        if let error = state.error, !state.chromeHidden {
            StatusCapsule(ring: .failed("PAGE"), line: error, openSettings: {}, retry: {}, dismiss: { state.error = nil })
                .padding(.top, 6)
                .transition(.move(edge: .top).combined(with: .opacity))
                .task(id: error) {
                    try? await Task.sleep(nanoseconds: 8_000_000_000)
                    if state.error == error { state.error = nil }
                }
        } else if !inTitle, let line = state.progressLine, line != dismissedLine, !state.chromeHidden {
            StatusCapsule(ring: state.ring, line: line,
                          openSettings: { showSettings = true },
                          retry: { js("DuoLeafReader.translate(\(state.page))") },
                          dismiss: { dismissedLine = line })
                .padding(.top, 6)
                .transition(.move(edge: .top).combined(with: .opacity))
        } else if hinting, !state.chromeHidden {
            StatusCapsule(ring: nil, line: String(localized: "轻点段落核对解析 · 按住原位透视英文"), openSettings: {}, retry: {}, dismiss: { hinting = false })
                .padding(.top, 6)
                .transition(.move(edge: .top).combined(with: .opacity))
                .accessibilityIdentifier("gestureHint")
                .task {
                    try? await Task.sleep(nanoseconds: 4_000_000_000)
                    hinting = false
                }
        }
    }

    /// M4d/M5b: the floating controls in one glass group; reading down, a small capsule with the ring and the page.
    @ViewBuilder private var bottomBar: some View {
        PMGlassContainer(spacing: 12) {
            if state.chromeHidden {
                HStack {
                    if let back = state.jumpBack { backButton(back) }
                    Spacer()
                    Button {
                        state.chromeHidden = false
                        js("DuoLeafReader.setChromeHidden(false)")
                    } label: {
                        HStack(spacing: 6) {
                            if let ring = state.ring { ProgressRing(state: ring, size: 14) }
                            Text(verbatim: "\(state.page)/\(state.pages)").font(.footnote.monospacedDigit())
                        }
                        .padding(.horizontal, 12).frame(minHeight: 36)
                    }
                    .foregroundStyle(.primary)
                    .pmGlass(in: Capsule(), interactive: true)
                    .pmGlassID("bar", in: glass)
                    .accessibilityLabel(Text("第 \(state.page) 页，共 \(state.pages) 页"))
                    .accessibilityIdentifier("pageIndicator")
                    // iOS polish: it lies over the text; once the page is known it steps back.
                    .opacity(quiet ? 0.28 : 1)
                    .animation(.easeInOut(duration: 0.4), value: quiet)
                    .task(id: state.page) {
                        quiet = false
                        try? await Task.sleep(nanoseconds: 1_200_000_000)
                        if !Task.isCancelled { quiet = true }
                    }
                }
            } else {
                VStack(spacing: 10) {
                    if let back = state.jumpBack { HStack { backButton(back); Spacer() } }
                    if jumping {
                        HStack(spacing: 12) {
                            Text(verbatim: "1").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                            Slider(value: $jumpTo, in: 1...Double(max(state.pages, 2)), step: 1) { editing in
                                if !editing { jump(to: Int(jumpTo)) }
                            }
                            Text(verbatim: "\(state.pages)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 18).padding(.vertical, 12)
                        .pmGlass(in: Capsule())
                        .pmGlassID("slider", in: glass)
                    }
                    HStack(spacing: 10) {
                        // M5e: one capsule for the two quiet controls (original / translation, the page), as
                        // Apple's bars group related buttons; the one prominent action beside it.
                        if roomForTwo { Spacer(minLength: 0) }
                        HStack(spacing: 0) {
                            if roomForTwo {
                                leavesPicker
                                Rectangle().fill(Color.primary.opacity(0.15)).frame(width: 1, height: 20)
                            }
                            // Beside the printed leaf there is nothing to switch to.
                            if !spread {
                                Button {
                                    // A page not translated yet has nothing to switch to: it is translated.
                                    if hasTranslation { original.toggle() } else if state.ring?.isUnderWay != true { act(.page) }
                                } label: {
                                    LanguageMark(original: original || !hasTranslation)
                                        .padding(.horizontal, 11)
                                        .frame(minWidth: 48, minHeight: 44)
                                        .fixedSize()
                                        .opacity(hasTranslation ? 1 : 0.6)
                                        .contentShape(Rectangle())
                                }
                                .accessibilityLabel(!hasTranslation ? Text("翻译本页") : original ? Text("显示译文") : Text("显示原文"))
                                .accessibilityIdentifier("originalToggle")
                                Rectangle().fill(Color.primary.opacity(0.15)).frame(width: 1, height: 20)
                            }
                            Button {
                                jumpTo = Double(state.page)
                                jumping.toggle()
                            } label: {
                                HStack(spacing: 6) {
                                    if let ring = state.ring { ProgressRing(state: ring, size: 12) }
                                    Text(verbatim: "\(state.page) / \(state.pages)").font(.subheadline.monospacedDigit().weight(.medium)).lineLimit(1).fixedSize()
                                }
                                .padding(.horizontal, 14)
                                .frame(minWidth: 64, minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .accessibilityLabel(Text("第 \(state.page) 页，共 \(state.pages) 页"))
                            .accessibilityIdentifier("pageIndicator")
                            Rectangle().fill(Color.primary.opacity(0.15)).frame(width: 1, height: 20)
                            Button { showLook = true } label: {
                                // Not the "textformat" symbol: in Chinese it is drawn as the word 格式.
                                Text(verbatim: "Aa")
                                    .font(.body.weight(.medium))
                                    .fixedSize()
                                    .padding(.horizontal, 12)
                                    .frame(minWidth: 44, minHeight: 44)
                                    .contentShape(Rectangle())
                            }
                            .accessibilityLabel(Text("外观"))
                            .accessibilityIdentifier("lookButton")
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.primary)
                        .pmGlass(in: Capsule(), interactive: true)
                        .pmGlassID("page", in: glass)
                        if !roomForTwo { Spacer(minLength: 0) }
                        if let action = mainAction { actionButton(action) }
                        if roomForTwo { Spacer(minLength: 0) }
                    }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        // As the system's own bars: the controls stop growing before they hide the page.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    /// Both leaves, or the translated page alone and larger.
    private var leavesPicker: some View {
        HStack(spacing: 2) {
            ForEach([false, true], id: \.self) { single in
                let on = forceSingleOnPad == single
                Button { forceSingleOnPad = single } label: {
                    (single ? Text("单页") : Text("双叶"))
                        .font(.subheadline.weight(on ? .semibold : .regular))
                        .lineLimit(1).fixedSize()
                        .padding(.horizontal, 11)
                        .frame(minHeight: 32)
                        .background { if on { Capsule().fill(Color.primary.opacity(0.12)) } }
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier(single ? "leavesSingle" : "leavesBoth")
            }
        }
        .padding(.horizontal, 6)
    }

    /// Books-C: back to the page the jump started from.
    private func backButton(_ back: JumpBack) -> some View {
        Button { jump(to: back.page) } label: {
            Label("回到第 \(back.page) 页", systemImage: "arrow.uturn.backward")
                .font(.footnote.weight(.medium))
                .padding(.horizontal, 14).frame(minHeight: 36)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.primary)
        .pmGlass(in: Capsule(), interactive: true)
        .pmGlassID("back", in: glass)
        .transition(.opacity)
        .accessibilityIdentifier("jumpBack")
    }
}

/// The paper is being read in; said only when it takes a moment.
struct OpeningPaper: View {
    @State private var shown = false

    var body: some View {
        VStack(spacing: 10) {
            ProgressView()
            Text("正在打开论文…").font(.footnote).foregroundStyle(.secondary)
        }
        .padding(18)
        // By night the page under it is white already, before anything is drawn on it.
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .opacity(shown ? 1 : 0)
        .task {
            try? await Task.sleep(nanoseconds: 400_000_000)
            withAnimation(.easeIn(duration: 0.2)) { shown = true }
        }
        .accessibilityIdentifier("openingPaper")
    }
}

/// iOS polish: which text the page shows, in the letters themselves: 文 (the translation) or A (the original).
struct LanguageMark: View {
    let original: Bool

    var body: some View {
        Text(verbatim: original ? "A" : "\u{6587}")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(original ? Color.primary : Color.white)
            .frame(width: 26, height: 26)
            .background(original ? Color.clear : Color.accentColor, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(original ? Color.primary.opacity(0.45) : Color.clear, lineWidth: 1.5))
    }
}

/// M5b: the system share sheet for a file (save to Files, AirDrop, mail…).
struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// M5b: a file the reader made (the translated PDF).
struct ExportedFile: Identifiable, Equatable {
    let url: URL
    var id: URL { url }

    static let root = "export-"

    static func folder() -> String { root + UUID().uuidString }

    /// "Paper (简体中文)", without what a file name cannot hold.
    static func name(paper: String, language: String) -> String {
        let label = ["zh-CN": "简体中文", "zh-TW": "繁體中文", "en": "English"][language] ?? language
        return "\(paper.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")) (\(label))"
    }

    /// Exports of more than an hour ago: shared or given up by now.
    static func tidy(in folder: URL = FileManager.default.temporaryDirectory.appendingPathComponent("DuoLeaf", isDirectory: true), now: Date = Date()) {
        for old in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] where old.lastPathComponent.hasPrefix(root) {
            let made = (try? old.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            if now.timeIntervalSince(made) > 3600 { try? FileManager.default.removeItem(at: old) }
        }
    }
}

/// iOS audit: an export that holds only part of the paper in translation.
struct PartialExport: Equatable {
    let url: URL
    let pages: Int
    let total: Int
}

/// M5b: a deep explanation as it came back.
enum ExplanationResult: Equatable {
    case success([ExplanationSection])
    case failure(String)
}

struct ExplanationSection: Equatable {
    let label: String
    let text: String
}

/// M4c: a paragraph the reader tapped.
struct TappedBlock: Identifiable, Equatable {
    enum Kind: String { case translated, unfit, failed, original }
    let id: String
    let page: Int
    let kind: Kind
    let source: String
    let translation: String
    let reason: String?
    /// Where it is printed (PDF space), for the leaf beside the translation.
    let areas: [CGRect]
    /// The figures of other pages it speaks of, by key.
    let figures: [String]
    var mark: PrintedMark? { areas.isEmpty ? nil : PrintedMark(page: page, areas: areas) }

    static func rects(_ boxes: Any?) -> [CGRect] {
        let all = boxes as? [[NSNumber]] ?? []
        return all.compactMap { box -> CGRect? in
            guard box.count == 4 else { return nil }
            let v: [Double] = box.map { $0.doubleValue }
            return CGRect(x: v[0], y: v[1], width: v[2] - v[0], height: v[3] - v[1]).standardized
        }
    }

    init?(_ m: [String: Any]) {
        guard let id = m["id"] as? String, let page = m["page"] as? Int,
              let kind = Kind(rawValue: m["kind"] as? String ?? "") else { return nil }
        self.id = id
        self.page = page
        self.kind = kind
        source = m["source"] as? String ?? ""
        translation = m["translation"] as? String ?? ""
        reason = m["reason"] as? String
        areas = Self.rects(m["pdfRects"])
        figures = m["figures"] as? [String] ?? []
    }

    /// Why the page shows the original here, if it does.
    var note: String? {
        switch kind {
        case .translated: return nil
        case .unfit: return reason.map { String(localized: "此段放不下，页面上保留原文：\($0)") } ?? String(localized: "此段放不下，页面上保留原文")
        case .failed: return String(localized: "此段没有译文：服务没有返回结果。可以重译此段。")
        case .original: return String(localized: "此段还没有翻译。")
        }
    }
}

@MainActor
final class ReaderState: ObservableObject {
    @Published var pages = 0
    /// M4c: the paragraph shown in the sheet.
    @Published var tapped: TappedBlock?
    /// M4d: pages that show their translation (for the library), and whether the page in view is being translated.
    @Published var translatedPages: Set<Int> = []
    /// Pages laid out in this session: whether every paragraph has its translation (what the library counts).
    @Published var wholePages: [Int: Bool] = [:]
    @Published var viewBusy = false
    /// The page whose missing paragraphs are being asked for again.
    @Published var retrying: Int?
    /// Paragraphs of the page in view the service returned nothing for.
    var missing: Int { translation["\(page)"].flatMap(PageTally.init)?.missing ?? 0 }
    /// CI: what the last tap found (lengths only, no text).
    var lastTap: [String: Any]?
    @Published var page = 1
    @Published var rendered = 0
    /// The paper could not be read in (the line says why): nothing more to wait for.
    @Published var openFailed = false
    @Published var error: String?
    /// M2b: blocks per page and per type from the structure pipeline, and how long it took.
    @Published var blocks: [Int] = []
    var blockTypes: [String: Int] = [:]
    var structureMs = 0
    /// M3a: the platform self-test's results (CI).
    var selfTest: [String: String] = [:]
    /// M3b: per page, the translation's progress and the overlay's placement.
    var translation: [String: [String: Any]] = [:]
    /// M3c: one line about the page in view: translating, done (and what stayed original), or why not.
    @Published var progressLine: String?
    weak var webView: WKWebView?
    /// M5a: the page in view says a key is missing or wrong — the line opens the settings.
    @Published var needsSettings = false
    /// M5a: the reader page (or its line) asked for the settings.
    @Published var requestSettings = false
    /// M5a: after a reload (new settings, or WebKit's page process ended), the page to come back to.
    var resumePage: Int?
    /// M5a: times WebKit's page process ended and the reader came back by itself (CI reads it).
    var recoveries = 0
    /// M5a: CI's scroll and resize tests.
    var tests: [String: Any] = [:]
    /// M5c: single, spread (gutter) or spread-fold (the device's fold as the spine); CI reads it.
    var layout = "single" { didSet { if layout != oldValue { record(["type": "layout"]) } } }
    /// M5d: the whole paper being translated (done, total, failed, page, running), and the paper's file.
    @Published var whole: [String: Any] = [:]
    var documentFile = ""
    var wholeRunning: Bool { whole["running"] as? Bool ?? false }
    /// M5c: the top of the translated view (page, fraction of it), followed by the printed leaf: told straight to it,
    /// at every step of a scroll, not by drawing the reader anew.
    private(set) var position: (page: Int, fraction: Double) = (1, 0)
    let leafLink = LeafLink()
    /// By night: a page's figures (PDF space), which keep their colours on the printed leaf too.
    @Published var figures: [Int: [CGRect]] = [:]
    /// M5b: the bars tucked away while reading down.
    @Published var chromeHidden = false
    /// Books-C: the sections the structure pipeline found (nil until it has run), and the page a jump left from.
    @Published var contents: [ContentsEntry]?
    @Published var jumpBack: JumpBack?
    /// 0.2: the outline's titles and translations as the page tells them; the figures and tables; what a search found; a
    /// paragraph jumped to, marked on the printed leaf for a moment.
    @Published var outline: [[String: Any]] = []
    @Published var paperFigures: [FigureEntry] = []
    @Published var found: SearchFound?
    @Published var flashed: PrintedMark?

    /// Books-B: the paper and the bars' room, told to the page now and again when it has loaded.
    private var lookScript = ""
    private var desk = DuoleafTheme.readerCanvas
    /// The page went to the other view by itself.
    @Published var viewShown: ReadingView?
    func look(paper: PaperTheme, insets: BarInsets, fit: Bool, asText: Bool = false, textSize: Int = 17, beside: Bool = false) {
        lookScript = "DuoLeafReader.setPaper('\(paper.rawValue)');DuoLeafReader.setInsets(\(Int(insets.top.rounded())), \(Int(insets.bottom.rounded())));DuoLeafReader.setFit(\(fit));DuoLeafReader.setTextSize(\(textSize));DuoLeafReader.setBeside(\(beside));"
        desk = asText ? paper.sheetColor : paper.deskColor
        webView?.backgroundColor = desk
        if pages > 0 { webView?.evaluateJavaScript(lookScript) }
    }

    /// Books-C: scrolls to a page, or to a place on it, and remembers where the reader was.
    func jump(to target: Int, fraction: Double = 0) {
        let from = page
        jumpBack = JumpBack.after(from: from, to: target, existing: jumpBack)
        tests["jump"] = ["from": from, "to": target, "back": jumpBack?.page ?? 0]
        webView?.evaluateJavaScript(fraction > 0 ? "DuoLeafReader.goTo(\(target), \(fraction))" : "DuoLeafReader.goTo(\(target))")
    }

    /// M5b: the paper's title (its metadata, else its first title block).
    @Published var title: String?
    /// M5b: deep explanations and re-translations, by paragraph id.
    @Published var explanations: [String: ExplanationResult] = [:]
    @Published var retranslated: [String: Bool] = [:]
    /// M5b: the translated PDF, ready to share.
    @Published var exported: ExportedFile?
    @Published var partial: PartialExport?
    /// iCloud: the page cache's folder for this paper.
    @Published var cacheDir: String?

    /// M5b: the ring for the page in view.
    var ring: RingState? { translation["\(page)"].flatMap(RingState.of) }

    /// M5a: a reload is coming: remember the page in view; what the old page reported no longer holds.
    func prepareReload() {
        resumePage = page > 1 ? page : nil
        translation = [:]
        progressLine = nil
        needsSettings = false
        viewBusy = false
        retrying = nil
        error = nil
        tapped = nil
        rendered = 0
        openFailed = false
        // iOS audit: nor do the pages shown, or the whole paper under way: it ended with that page (its
        // translated pages are kept), and the menu offers it again.
        translatedPages = []
        wholePages = [:]
        if wholeRunning {
            whole["running"] = false
            LiveActivityController.shared.follow(whole, title: title ?? (documentFile as NSString).deletingPathExtension, file: documentFile)
        }
        whole = [:]
    }

    #if DEBUG
    private var measuring: Task<Void, Never>?
    #endif
    /// CI: where the printed leaf stands beside the translation, once it stands still: the same pages' tops in the window.
    func leafPlaced() {
        #if DEBUG
        measuring?.cancel()
        measuring = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 500_000_000)
            guard !Task.isCancelled, let self, let web = self.webView, let leaf = self.leafLink.leaf, let at = leaf.top else { return }
            let script = "[...document.querySelectorAll('.pm-ios-page')].map(e => { const r = (e.querySelector('.pm-repage') || e).getBoundingClientRect(); return [+e.dataset.page, r.left, r.top, r.width, r.height]; }).filter(r => r[2] < innerHeight && r[2] + r[4] > 0)"
            let rows = (try? await web.evaluateJavaScript(script)) as? [[Double]] ?? []
            let origin = web.convert(CGPoint.zero, to: nil)
            let there = Dictionary(rows.map { (Int($0[0]), CGRect(x: $0[1] + origin.x, y: $0[2] + origin.y, width: $0[3], height: $0[4])) }) { a, _ in a }
            let apart = SpreadLayout.apart(leaf.pagesInView, there)
            func short(_ v: CGFloat) -> Double { (Double(v) * 100).rounded() / 100 }
            self.tests["leaf"] = ["page": at.page, "fraction": short(at.fraction), "to": self.position.page, "toFraction": short(self.position.fraction),
                                  "dy": short(apart.top), "dw": short(apart.width), "compared": apart.pages, "marks": leaf.marksInView.count, "figures": self.figures.count]
            self.record(["type": "leaf"])
        }
        #endif
    }

    /// iOS audit: a page's state after a message. A new run replaces what the last one said (its error stayed
    /// for good); the layout's numbers stay until a run starts again.
    static func merged(_ entry: [String: Any], _ message: [String: Any]) -> [String: Any] {
        let overlay = message["type"] as? String == "overlay"
        var next = entry
        if !overlay {
            let done = message["status"] as? String == "done"
            next = message["type"] as? String == "waiting" ? entry : entry.filter { done && $0.key.hasPrefix("overlay.") }
        }
        for (k, v) in message where k != "type" && k != "page" { next[overlay ? "overlay.\(k)" : k] = v }
        return next
    }

    /// M5a: WebKit ended the page's process (memory pressure): load the page again, at the page in view.
    func recover(_ view: WKWebView) {
        recoveries += 1
        prepareReload()
        view.reload()
    }

    /// M5b: a double tap: zoom to the paragraph's column (its width filling the view), or back to the whole page.
    func zoom(_ m: [String: Any]) {
        guard let view = webView?.scrollView else { return }
        if view.zoomScale > view.minimumZoomScale + 0.01 {
            view.setZoomScale(view.minimumZoomScale, animated: true)
            return
        }
        guard let x = m["x"] as? Double, let y = m["y"] as? Double, let w = m["width"] as? Double, let h = m["height"] as? Double, w > 20 else { return }
        let margin = 8.0
        view.zoom(to: CGRect(x: x - margin, y: y, width: w + 2 * margin, height: max(h, 1)), animated: true)
    }

    static func needsSettings(_ e: [String: Any]) -> Bool {
        ["NO_API_KEY", "INVALID_API_KEY"].contains(e["error"] as? String ?? "")
    }

    static func describe(page: String, _ e: [String: Any]) -> String? {
        if let code = e["error"] as? String {
            switch code {
            case "NO_API_KEY": return String(localized: "第 \(page) 页没译：请先在设置里填写 API 密钥")
            case "HTTP_INSECURE": return String(localized: "第 \(page) 页没译：这个地址不能用明文 HTTP")
            case "RATE_LIMITED": return String(localized: "第 \(page) 页：服务商限流，稍后再试")
            case "INVALID_API_KEY": return String(localized: "第 \(page) 页没译：API 密钥无效")
            case "INVALID_MODEL": return String(localized: "第 \(page) 页没译：服务商不认这个模型")
            case "QUOTA_EXCEEDED": return String(localized: "第 \(page) 页没译：服务商额度用完了")
            case "NETWORK", "TIMEOUT": return String(localized: "第 \(page) 页没译：连不上服务商")
            case "BAD_RESPONSE": return String(localized: "第 \(page) 页没译：服务的回答不能用，可以再试一次")
            case "NO_TEXT_LAYER": return String(localized: "第 \(page) 页没有文字层（可能是扫描件）")
            default: return String(localized: "第 \(page) 页没译（\(code)）")
            }
        }
        if let tally = PageTally(e) {
            let missing = tally.missing, kept = tally.unfit
            if missing > 0 { return String(localized: "第 \(page) 页 · \(missing) 段没译成") }
            return kept > 0 ? String(localized: "第 \(page) 页已译 · \(kept) 处保留原文") : String(localized: "第 \(page) 页已译")
        }
        switch e["status"] as? String {
        case "done": return String(localized: "第 \(page) 页排版中…")
        case "error": return String(localized: "第 \(page) 页没译")
        case .some:
            switch e["waiting"] as? String {
            case "RATE_LIMITED": return String(localized: "第 \(page) 页：服务太忙，稍后自动再试")
            case .some: return String(localized: "第 \(page) 页：连不上服务商，正在再试")
            case nil: return String(localized: "正在翻译第 \(page) 页…")
            }
        default: return nil
        }
    }

    /// M4d: the page is being translated or laid out (the translate button waits).
    static func busy(_ e: [String: Any]) -> Bool {
        if e["error"] != nil || e["overlay.committed"] != nil { return false }
        guard let status = e["status"] as? String else { return false }
        return status != "error"
    }

    /// What the reader page reported, written for CI (Documents/pm-status.json).
    func record(_ message: [String: Any]) {
        if message["type"] as? String == "position" {
            position = (message["page"] as? Int ?? 1, message["fraction"] as? Double ?? 0)
            leafLink.leaf?.show(position.page, fraction: position.fraction)
            return
        }
        switch message["type"] as? String {
        case "opened":
            pages = message["pages"] as? Int ?? 0
            webView?.backgroundColor = desk
            webView?.evaluateJavaScript(lookScript)
        case "rendered" where resumePage != nil:
            rendered += 1
            // M5a: back to the page read before the reload, once the pages have their places.
            if let target = resumePage {
                resumePage = nil
                webView?.evaluateJavaScript("DuoLeafReader.goTo(\(target))")
            }
        case "whole":
            whole = message
            LiveActivityController.shared.follow(message, title: title ?? (documentFile as NSString).deletingPathExtension, file: documentFile)
            tests["whole"] = message.filter { $0.key != "type" }
            tests["activity"] = LiveActivityController.shared.log
        case "figures":
            if let n = message["page"] as? Int { figures[n] = TappedBlock.rects(message["boxes"]) }
            leafPlaced()
        case "chrome":
            chromeHidden = message["hidden"] as? Bool ?? false
            var log = (tests["chrome"] as? [String: Any])?["log"] as? [String] ?? []
            log.append("\(chromeHidden ? "hide" : "show"):\(message["why"] as? String ?? "")@\(message["top"] as? Int ?? -1)")
            tests["chrome"] = ["hidden": chromeHidden, "log": Array(log.suffix(12))]
        case "view": viewShown = ReadingView(rawValue: message["view"] as? String ?? "")
        case "haptic": UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case "zoom": zoom(message)
        case "title": title = message["title"] as? String
        case "contents":
            let items = message["items"] as? [[String: Any]] ?? []
            contents = ContentsEntry.from(items)
            tests["contents"] = ["count": contents?.count ?? 0, "translated": contents?.filter { $0.translation != nil }.count ?? 0]
        case "outline": outline = message["items"] as? [[String: Any]] ?? []
        case "figureIndex":
            paperFigures = FigureEntry.from(message["items"])
            tests["figureIndex"] = ["count": paperFigures.count, "translated": paperFigures.filter { $0.translation != nil }.count]
        case "found":
            found = SearchFound(query: message["query"] as? String ?? "", hits: SearchHit.from(message["hits"]), total: message["total"] as? Int ?? 0,
                                reading: message["reading"] as? Bool ?? false, translated: message["translated"] as? Int ?? 0)
        case "flash":
            let mark = PrintedMark(page: message["page"] as? Int ?? 0, areas: TappedBlock.rects(message["pdfRects"]))
            flashed = mark
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { [weak self] in if self?.flashed == mark { self?.flashed = nil } }
        case "explanation":
            guard let id = message["id"] as? String else { break }
            if let sections = message["sections"] as? [[String: Any]] {
                explanations[id] = .success(sections.map { ExplanationSection(label: $0["label"] as? String ?? "", text: $0["text"] as? String ?? "") })
            } else {
                explanations[id] = .failure(message["error"] as? String ?? "UNKNOWN")
            }
            tests["explanation"] = ["sections": (message["sections"] as? [Any])?.count ?? 0, "error": message["error"] as? String ?? ""]
        case "cache": cacheDir = message["dir"] as? String
        case "retried":
            retrying = nil
            tests["retried"] = message.filter { $0.key != "type" }
        case "retranslated":
            if let id = message["id"] as? String { retranslated[id] = message["ok"] as? Bool ?? false }
        case "exported":
            if let path = message["path"] as? String {
                let url = URL(fileURLWithPath: path), pages = message["pages"] as? Int ?? 0, total = message["total"] as? Int ?? 0
                if pages < total { partial = PartialExport(url: url, pages: pages, total: total) } else { exported = ExportedFile(url: url) }
            } else if message["error"] as? String == "NOTHING_TRANSLATED" {
                error = String(localized: "还没有当前语言和服务商的译文，先翻译再导出")
            } else if let e = message["error"] as? String { error = String(localized: "没能导出译文 PDF（\(e)）") }
            tests["exported"] = message.filter { $0.key != "type" }
        case "scrolltest", "texttest", "resizetest", "relayout", "looktest":
            if let type = message["type"] as? String { tests[type] = message.filter { $0.key != "type" } }
        case "page":
            page = message["page"] as? Int ?? page
            if let back = jumpBack, !back.stands(at: page) { jumpBack = nil }
            progressLine = translation["\(page)"].flatMap { Self.describe(page: "\(page)", $0) }
            viewBusy = translation["\(page)"].map(Self.busy) ?? false
            needsSettings = translation["\(page)"].map(Self.needsSettings) ?? false
        case "rendered": rendered += 1
        case "error":
            error = message["message"] as? String
            if rendered == 0 { openFailed = true }
        case "selftest": selfTest = message["results"] as? [String: String] ?? [:]
        case "block":
            tapped = TappedBlock(message)
            leafPlaced()
            lastTap = tapped.map { ["page": $0.page, "id": $0.id, "kind": $0.kind.rawValue, "figures": $0.figures.count, "source": $0.source.count, "translation": $0.translation.count] }
        case "translation", "overlay", "waiting":
            let page = "\(message["page"] as? Int ?? 0)"
            let entry = Self.merged(translation[page] ?? [:], message)
            translation[page] = entry
            // The line is about the page in view, not the page ahead that was translated last.
            if page == "\(self.page)" || self.page == 0 {
                progressLine = Self.describe(page: page, entry)
                viewBusy = Self.busy(entry)
                needsSettings = Self.needsSettings(entry)
                // M5f: the page in view also drives a Live Activity (seen only when the reader leaves the app).
                if !wholeRunning, #available(iOS 16.2, *), let n = Int(page) {
                    LiveActivityController.shared.followPage(DuoLeafActivityAttributes.ContentState.page(n, entry: entry),
                                                             title: title ?? (documentFile as NSString).deletingPathExtension, file: documentFile)
                    tests["activity"] = LiveActivityController.shared.log
                }
            }
            if message["type"] as? String == "overlay", let tally = PageTally(entry), let n = Int(page) {
                if tally.placed > 0 { translatedPages.insert(n) }
                // Counted as translated only when no paragraph is missing its translation.
                wholePages[n] = tally.placed > 0 && tally.missing == 0
            }
        case "structure":
            blocks = message["blocks"] as? [Int] ?? []
            blockTypes = message["types"] as? [String: Int] ?? [:]
            structureMs = message["ms"] as? Int ?? 0
        default: break
        }
        var status: [String: Any] = ["pages": pages, "page": page, "rendered": rendered, "error": error ?? NSNull(), "at": ISO8601DateFormatter().string(from: Date())]
        if !blocks.isEmpty { status["structure"] = ["blocks": blocks, "types": blockTypes, "ms": structureMs] }
        if !selfTest.isEmpty { status["selftest"] = selfTest }
        if !translation.isEmpty { status["translation"] = translation }
        if let lastTap { status["tap"] = lastTap }
        if !tests.isEmpty { status["tests"] = tests }
        if recoveries > 0 { status["recoveries"] = recoveries }
        status["layout"] = layout
        #if DEBUG
        // CI only: the store build writes nothing the reader did not ask for (Documents shows in the Files app).
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        if let data = try? JSONSerialization.data(withJSONObject: status, options: [.prettyPrinted]) {
            try? data.write(to: docs.appendingPathComponent("pm-status.json"))
        }
        #endif
    }
}

struct ReaderWebView: UIViewRepresentable {
    let document: URL
    let state: ReaderState
    /// iOS polish: drawn without the printed margins from the first page on.
    var fit = false
    /// Its paper from the first drawing on (a white page by night would flash).
    var paper = PaperTheme.original
    /// Reading view, from the start.
    var asText = false
    var textSize = 17

    func makeCoordinator() -> Coordinator { Coordinator(state: state) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        // M5c: the same (mobile) WebKit on iPad as on iPhone — the reader page and its layout were measured there.
        config.defaultWebpagePreferences.preferredContentMode = .mobile
        config.setURLSchemeHandler(AppSchemeHandler(document: document), forURLScheme: AppSchemeHandler.scheme)
        config.userContentController.add(context.coordinator, name: "pm")
        // M3a: the core's platform (prefs, Keychain, URLSession, files), with the prefs the page reads at once.
        let bridge = NativeBridge()
        context.coordinator.bridge = bridge
        // M5a: the page's "open the settings" (e.g. on a missing key) opens them.
        bridge.onOpenSettings = { [weak state] in state?.requestSettings = true }
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        // CI: `-PMConfigure {"prefs":{…},"keys":{"provider":"key"}}` sets prefs and keys before the page loads.
        if let i = args.firstIndex(of: "-PMConfigure"), i + 1 < args.count,
           let data = args[i + 1].data(using: .utf8), let conf = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            var prefs = bridge.prefs
            for (k, v) in conf["prefs"] as? [String: Any] ?? [:] { prefs[TranslationSettings.ns + k] = v }
            bridge.prefs = prefs
            for (provider, key) in conf["keys"] as? [String: String] ?? [:] { try? Keychain(service: bridge.keychainService).set(account: provider, secret: key) }
        }
        #endif
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: NativeBridge.name)
        config.userContentController.addUserScript(WKUserScript(source: bridge.bootScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        state.webView = view
        view.isOpaque = false
        view.backgroundColor = asText ? paper.sheetColor : paper.deskColor // as reader.html's page background
        view.scrollView.contentInsetAdjustmentBehavior = .never // Books-B: the page keeps its own room for the bars
        #if DEBUG
        if #available(iOS 16.4, *) { view.isInspectable = true }
        #endif
        let docURL = "\(AppSchemeHandler.scheme)://doc/current.pdf"
        var hash = "doc=\(docURL)"
        if fit { hash += "&fit=1" }
        hash += "&size=\(textSize)"
        hash += "&paper=\(paper.rawValue)"
        if asText { hash += "&view=text" }
        #if DEBUG
        // CI: `-PMSelfTest <mock server URL>` runs the platform self-test (src/web/selfTest.ts).
        if let i = args.firstIndex(of: "-PMSelfTest"), i + 1 < args.count,
           let mock = args[i + 1].addingPercentEncoding(withAllowedCharacters: .alphanumerics) {
            hash += "&selftest=\(mock)"
        }
        // CI: `-PMTranslate <page>` translates that page once its structure is known.
        if let i = args.firstIndex(of: "-PMTranslate"), i + 1 < args.count, let page = Int(args[i + 1]) {
            hash += "&translate=\(page)"
        }
        // CI (M5a): `-PMScrollTest` scrolls through the paper and reports the most canvases alive;
        // `-PMResizeTest` narrows the view once page 1 is translated and reports how it followed.
        if args.contains("-PMScrollTest") { hash += "&scrolltest=1" }
        if args.contains("-PMLookTest") { hash += "&looktest=1" }
        if args.contains("-PMTextTest") { hash += "&texttest=1" }
        if args.contains("-PMResizeTest") { hash += "&resizetest=1" }
        // CI (M5b): `-PMExportTest` exports the translated PDF once page 1 is laid over; `-PMExplainTest` explains the tapped paragraph.
        if args.contains("-PMExportTest") { hash += "&exporttest=1" }
        if args.contains("-PMExplainTest") { hash += "&explaintest=1" }
        // CI (M5d): `-PMWholeTest` translates the whole paper (and so starts the Live Activity).
        if args.contains("-PMWholeTest") { hash += "&wholetest=1" }
        // CI: `-PMTapBlock <page>` taps page's first placed paragraph once it is laid out (M4c).
        if let i = args.firstIndex(of: "-PMTapBlock"), i + 1 < args.count, let page = Int(args[i + 1]) {
            hash += "&tapblock=\(page)"
        }
        // CI (0.2): `-PMTapFigure <page>` taps its first paragraph that speaks of a figure elsewhere.
        if let i = args.firstIndex(of: "-PMTapFigure"), i + 1 < args.count, let page = Int(args[i + 1]) {
            hash += "&tapblock=\(page)&tapfigure=1"
        }
        #endif
        view.load(URLRequest(url: URL(string: "\(AppSchemeHandler.scheme)://app/reader.html#\(hash)")!))
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        // M5a: requests still on their way belong to a reader that is gone.
        let bridge = coordinator.bridge
        Task { @MainActor in bridge?.cancelAll() }
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "pm")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: NativeBridge.name, contentWorld: .page)
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        let state: ReaderState
        /// M5a: the page's native side, to cancel its requests when the reader closes.
        var bridge: NativeBridge?
        init(state: ReaderState) { self.state = state }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any] else { return }
            Task { @MainActor in self.state.record(body) }
        }

        /// M5a: WebKit ended the page's process (usually memory): the reader loads again by itself, at the same page.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            Task { @MainActor in self.state.recover(webView) }
        }
    }
}

/// pm://app/<file> serves the bundled reader (Web/), pm://doc/current.pdf the open paper.
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "pm"
    let document: URL

    init(document: URL) { self.document = document }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let file = Self.file(for: url, document: document)
        // M5a: mapped, not copied — a large paper is not read into memory at once.
        guard let file, let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let headers = [
            "Content-Type": Self.mimeType(for: file.pathExtension),
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "\(Self.scheme)://app",
            "Cache-Control": "no-store"
        ]
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    /// The file a pm: URL may serve, or nil: a plain file in the bundle's Web/,
    /// one in Web/cmaps or Web/standard_fonts (PDF.js data), or the open paper.
    static func file(for url: URL, document: URL, bundle: Bundle = .main) -> URL? {
        switch url.host {
        case "app":
            let parts = url.path.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
            let allowedDirs: Set<String> = ["cmaps", "standard_fonts", "fonts"]  // M5b: fonts/ for the translated PDF
            if parts.isEmpty || parts.contains(where: { $0.isEmpty || $0 == ".." || $0 == "." || $0.contains("\\") }) { return nil }
            if parts.count == 1 { return bundle.url(forResource: parts[0], withExtension: nil, subdirectory: "Web") }
            if parts.count == 2, allowedDirs.contains(parts[0]) { return bundle.url(forResource: parts[1], withExtension: nil, subdirectory: "Web/\(parts[0])") }
            return nil
        case "doc":
            return url.path == "/current.pdf" ? document : nil
        default:
            return nil
        }
    }

    static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json"
        case "pdf": return "application/pdf"
        case "bcmap", "pfb", "ttf": return "application/octet-stream"
        default: return "application/octet-stream"
        }
    }
}
