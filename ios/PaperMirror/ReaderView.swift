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
    /// A new value reloads the page, which then reads the saved settings.
    @State private var reload = UUID()
    /// M4d: every page as the PDF draws it (the translations hidden).
    @State private var original = false
    @State private var jumping = false
    @State private var jumpTo = 1.0

    var body: some View {
        ReaderWebView(document: document, state: state)
            .id(reload)
            .ignoresSafeArea(edges: .bottom)
            .navigationTitle(document.deletingPathExtension().lastPathComponent)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { showSettings = true } label: { Label("设置", systemImage: "gearshape") }
                }
            }
            // M5a: the page reloads (to read the new settings) only when they changed, and comes back to the same page.
            .sheet(isPresented: $showSettings) {
                SettingsView { changed in
                    guard changed else { return }
                    state.prepareReload()
                    original = false
                    reload = UUID()
                }
            }
            // M5a: the page asked for the settings (NativeBridge ui.openSettings), or the line says a key is missing.
            .onChange(of: state.requestSettings) { asked in
                if asked { showSettings = true; state.requestSettings = false }
            }
            // M4c: a tapped paragraph, its original beside its translation (the page shows the original in place meanwhile).
            .sheet(item: $state.tapped, onDismiss: { state.webView?.evaluateJavaScript("PaperMirrorReader.unpeek()") }) { block in
                BlockSheet(block: block)
            }
            .overlay(alignment: .top) {
                if let line = state.progressLine {
                    HStack(spacing: 6) {
                        if state.viewBusy { ProgressView().controlSize(.mini) }
                        Text(line).font(.footnote)
                        if state.needsSettings { Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(.secondary) }
                    }
                    .contentShape(Capsule())
                    .onTapGesture { if state.needsSettings { showSettings = true } }
                    .accessibilityAddTraits(state.needsSettings ? .isButton : [])
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .pmGlass(in: Capsule())
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .accessibilityIdentifier("translationProgress")
                }
            }
            .overlay(alignment: .bottom) { if state.pages > 0 { toolbar } }
            .overlay {
                if let error = state.error {
                    // M5a: a page's error can be closed, and goes by itself after a while.
                    HStack(alignment: .top, spacing: 10) {
                        Label(error, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.red)
                        Button { state.error = nil } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                            .accessibilityLabel(Text("关闭"))
                    }
                    .padding()
                    .pmGlass(in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .padding(.horizontal, 24)
                    .task(id: error) {
                        try? await Task.sleep(nanoseconds: 8_000_000_000)
                        if state.error == error { state.error = nil }
                    }
                }
            }
            .animation(.easeInOut(duration: 0.25), value: state.progressLine)
            .animation(.easeInOut(duration: 0.25), value: jumping)
            .onChange(of: state.pages) { pages in store.noteOpened(document, pages: pages) }
            .onChange(of: state.translatedPages) { pages in pages.forEach { store.noteTranslated(document, page: $0) } }
            .onChange(of: original) { on in state.webView?.evaluateJavaScript("PaperMirrorReader.showOriginal(\(on))") }
            .onAppear { store.noteOpened(document) }
    }

    /// M4d: the floating controls: original / translation, translate, the page and a slider to jump.
    private var toolbar: some View {
        VStack(spacing: 10) {
            if jumping {
                HStack(spacing: 12) {
                    Text(verbatim: "1").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    Slider(value: $jumpTo, in: 1...Double(max(state.pages, 2)), step: 1) { editing in
                        if !editing { state.webView?.evaluateJavaScript("PaperMirrorReader.goTo(\(Int(jumpTo)))") }
                    }
                    Text(verbatim: "\(state.pages)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
                .padding(.horizontal, 18).padding(.vertical, 12)
                .pmGlass(in: Capsule())
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            HStack(spacing: 4) {
                Button { original.toggle() } label: {
                    Image(systemName: original ? "doc.plaintext" : "doc.plaintext.fill")
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(original ? Text("显示译文") : Text("显示原文"))
                .accessibilityIdentifier("originalToggle")
                Button {
                    original = false
                    state.webView?.evaluateJavaScript("PaperMirrorReader.translate()")
                } label: {
                    Label("翻译本页", systemImage: "character.bubble.fill")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 14).frame(height: 44)
                        .foregroundStyle(.white)
                        .background(Color.accentColor, in: Capsule())
                }
                .disabled(state.viewBusy)
                .accessibilityIdentifier("translateButton")
                Button {
                    jumpTo = Double(state.page)
                    jumping.toggle()
                } label: {
                    Text(verbatim: "\(state.page) / \(state.pages)")
                        .font(.subheadline.monospacedDigit())
                        .padding(.horizontal, 12).frame(minWidth: 64, minHeight: 44)
                }
                .accessibilityLabel(Text("第 \(state.page) 页，共 \(state.pages) 页"))
                .accessibilityIdentifier("pageIndicator")
            }
            .foregroundStyle(.primary)
            .padding(4)
            .pmGlass(in: Capsule(), interactive: true)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
    }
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

    init?(_ m: [String: Any]) {
        guard let id = m["id"] as? String, let page = m["page"] as? Int,
              let kind = Kind(rawValue: m["kind"] as? String ?? "") else { return nil }
        self.id = id
        self.page = page
        self.kind = kind
        source = m["source"] as? String ?? ""
        translation = m["translation"] as? String ?? ""
        reason = m["reason"] as? String
    }

    /// Why the page shows the original here, if it does.
    var note: String? {
        switch kind {
        case .translated: return nil
        case .unfit: return reason.map { String(localized: "此段放不下，页面上保留原文：\($0)") } ?? String(localized: "此段放不下，页面上保留原文")
        case .failed: return String(localized: "此段没有译文：服务没有返回结果。点“翻译本页”可以再试。")
        case .original: return String(localized: "此段还没有翻译。")
        }
    }
}

struct BlockSheet: View {
    let block: TappedBlock
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let note = block.note {
                    Section { Label(note, systemImage: "info.circle").font(.footnote) }
                }
                if !block.translation.isEmpty {
                    Section("译文") {
                        Text(block.translation).textSelection(.enabled)
                        Button { UIPasteboard.general.string = block.translation } label: { Label("拷贝译文", systemImage: "doc.on.doc") }
                    }
                }
                Section("原文") {
                    Text(block.source).textSelection(.enabled)
                    Button { UIPasteboard.general.string = block.source } label: { Label("拷贝原文", systemImage: "doc.on.doc") }
                }
            }
            .navigationTitle(String(localized: "第 \(block.page) 页"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("blockSheet")
    }
}

@MainActor
final class ReaderState: ObservableObject {
    @Published var pages = 0
    /// M4c: the paragraph shown in the sheet.
    @Published var tapped: TappedBlock?
    /// M4d: pages that show their translation (for the library), and whether the page in view is being translated.
    @Published var translatedPages: Set<Int> = []
    @Published var viewBusy = false
    /// CI: what the last tap found (lengths only, no text).
    var lastTap: [String: Any]?
    @Published var page = 1
    @Published var rendered = 0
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

    /// M5a: a reload is coming: remember the page in view; what the old page reported no longer holds.
    func prepareReload() {
        resumePage = page > 1 ? page : nil
        translation = [:]
        progressLine = nil
        needsSettings = false
        viewBusy = false
        error = nil
        tapped = nil
        rendered = 0
    }

    /// M5a: WebKit ended the page's process (memory pressure): load the page again, at the page in view.
    func recover(_ view: WKWebView) {
        recoveries += 1
        prepareReload()
        view.reload()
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
            case "NO_TEXT_LAYER": return String(localized: "第 \(page) 页没有文字层（可能是扫描件）")
            default: return String(localized: "第 \(page) 页没译（\(code)）")
            }
        }
        if let committed = e["overlay.committed"] as? Int, let replaceable = e["overlay.replaceable"] as? Int {
            let kept = max(0, replaceable - committed)
            return kept > 0 ? String(localized: "第 \(page) 页已译 · \(kept) 处保留原文") : String(localized: "第 \(page) 页已译")
        }
        switch e["status"] as? String {
        case "done": return String(localized: "第 \(page) 页排版中…")
        case "error": return String(localized: "第 \(page) 页没译")
        case .some: return String(localized: "正在翻译第 \(page) 页…")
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
        switch message["type"] as? String {
        case "opened": pages = message["pages"] as? Int ?? 0
        case "rendered" where resumePage != nil:
            rendered += 1
            // M5a: back to the page read before the reload, once the pages have their places.
            if let target = resumePage {
                resumePage = nil
                webView?.evaluateJavaScript("PaperMirrorReader.goTo(\(target))")
            }
        case "scrolltest", "resizetest", "relayout":
            if let type = message["type"] as? String { tests[type] = message.filter { $0.key != "type" } }
        case "page":
            page = message["page"] as? Int ?? page
            progressLine = translation["\(page)"].flatMap { Self.describe(page: "\(page)", $0) }
            viewBusy = translation["\(page)"].map(Self.busy) ?? false
            needsSettings = translation["\(page)"].map(Self.needsSettings) ?? false
        case "rendered": rendered += 1
        case "error": error = message["message"] as? String
        case "selftest": selfTest = message["results"] as? [String: String] ?? [:]
        case "block":
            tapped = TappedBlock(message)
            lastTap = tapped.map { ["page": $0.page, "id": $0.id, "kind": $0.kind.rawValue, "source": $0.source.count, "translation": $0.translation.count] }
        case "translation", "overlay":
            let page = "\(message["page"] as? Int ?? 0)"
            var entry = translation[page] ?? [:]
            for (k, v) in message where k != "type" && k != "page" { entry[message["type"] as? String == "overlay" ? "overlay.\(k)" : k] = v }
            translation[page] = entry
            // The line is about the page in view, not the page ahead that was translated last.
            if page == "\(self.page)" || self.page == 0 {
                progressLine = Self.describe(page: page, entry)
                viewBusy = Self.busy(entry)
                needsSettings = Self.needsSettings(entry)
            }
            if message["type"] as? String == "overlay", (entry["overlay.committed"] as? Int ?? 0) > 0, let n = Int(page) { translatedPages.insert(n) }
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

    func makeCoordinator() -> Coordinator { Coordinator(state: state) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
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
        view.backgroundColor = .systemGroupedBackground
        view.scrollView.contentInsetAdjustmentBehavior = .automatic
        #if DEBUG
        if #available(iOS 16.4, *) { view.isInspectable = true }
        #endif
        let docURL = "\(AppSchemeHandler.scheme)://doc/current.pdf"
        var hash = "doc=\(docURL)"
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
        if args.contains("-PMResizeTest") { hash += "&resizetest=1" }
        // CI: `-PMTapBlock <page>` taps page's first placed paragraph once it is laid out (M4c).
        if let i = args.firstIndex(of: "-PMTapBlock"), i + 1 < args.count, let page = Int(args[i + 1]) {
            hash += "&tapblock=\(page)"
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
            let allowedDirs: Set<String> = ["cmaps", "standard_fonts"]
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
