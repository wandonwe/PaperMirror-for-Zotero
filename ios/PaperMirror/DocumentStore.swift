// TRACE 6.0 (iOS M2a): the papers the app keeps, as copies in its own
// Documents/Library folder (the reader never holds a security-scoped URL).
import Foundation

/// M4d: what the library shows about a paper: when it was last read, its page
/// count and which pages are translated (kept by file name in UserDefaults).
struct PaperInfo: Equatable {
    var opened: Date?
    var pages = 0
    var translated: Set<Int> = []
    /// M5b: the paper's title (metadata, else its first title block) and the page last read.
    var title: String?
    var lastPage = 0

    init() {}
    init(_ dict: [String: Any]) {
        opened = (dict["opened"] as? Double).map(Date.init(timeIntervalSince1970:))
        pages = dict["pages"] as? Int ?? 0
        translated = Set(dict["translated"] as? [Int] ?? [])
        title = dict["title"] as? String
        lastPage = dict["lastPage"] as? Int ?? 0
    }
    var dict: [String: Any] {
        var d: [String: Any] = ["pages": pages, "translated": translated.sorted(), "lastPage": lastPage]
        if let opened { d["opened"] = opened.timeIntervalSince1970 }
        if let title { d["title"] = title }
        return d
    }
}

@MainActor
final class DocumentStore: ObservableObject {
    @Published private(set) var documents: [URL] = []
    @Published private(set) var info: [String: PaperInfo] = [:]
    static let infoKey = "PaperMirror.library"
    /// The paper the library shows open (set by an import or a launch argument).
    @Published var opened: URL?
    @Published var lastError: String?

    let folder: URL
    private let defaults: UserDefaults

    /// `folder`, `arguments` and `defaults` are for tests; the app uses Documents/Library, its launch arguments and the standard defaults.
    init(folder: URL? = nil, arguments: [String] = ProcessInfo.processInfo.arguments, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.folder = folder ?? docs.appendingPathComponent("Library", isDirectory: true)
        try? FileManager.default.createDirectory(at: self.folder, withIntermediateDirectories: true)
        reload()
        #if DEBUG
        // CI and screenshots: `-PMOpen name.pdf` opens Documents/Library/name.pdf at launch.
        let args = arguments
        if let i = args.firstIndex(of: "-PMOpen"), i + 1 < args.count, !args[i + 1].contains("/") {
            let url = self.folder.appendingPathComponent(args[i + 1])
            if FileManager.default.fileExists(atPath: url.path) { opened = url }
        }
        #endif
    }

    func reload() {
        let stored = defaults.dictionary(forKey: Self.infoKey) ?? [:]
        info = stored.compactMapValues { ($0 as? [String: Any]).map(PaperInfo.init) }
        let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles])) ?? []
        // Most recently read first; papers never opened by when they were added.
        documents = items
            .filter { $0.pathExtension.lowercased() == "pdf" }
            .sorted { recency($0) > recency($1) }
    }

    func info(for url: URL) -> PaperInfo { info[url.lastPathComponent] ?? PaperInfo() }

    /// The reader opened a paper (and knows its page count).
    func noteOpened(_ url: URL, pages: Int? = nil) {
        update(url) {
            $0.opened = Date()
            if let pages, pages > 0 { $0.pages = pages }
        }
    }

    /// A page of the paper now shows its translation.
    func noteTranslated(_ url: URL, page: Int) {
        guard !info(for: url).translated.contains(page) else { return }
        update(url) { $0.translated.insert(page) }
    }

    /// M5b: the page in view, to come back to it next time.
    func notePage(_ url: URL, page: Int) {
        guard page > 0, info(for: url).lastPage != page else { return }
        update(url) { $0.lastPage = page }
    }

    /// M5b: the paper's title, for its card.
    func noteTitle(_ url: URL, title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, info(for: url).title != t else { return }
        update(url) { $0.title = t }
    }

    /// M5b: several PDFs at once (dropped on the library).
    func importAll(_ urls: [URL]) -> Bool {
        let pdfs = urls.filter { $0.pathExtension.lowercased() == "pdf" }
        let before = documents.count
        for url in pdfs { _ = open(importing: url) }
        opened = nil
        reload()
        return documents.count > before || !pdfs.isEmpty
    }

    private func update(_ url: URL, _ change: (inout PaperInfo) -> Void) {
        var entry = info(for: url)
        change(&entry)
        info[url.lastPathComponent] = entry
        var stored = defaults.dictionary(forKey: Self.infoKey) ?? [:]
        stored[url.lastPathComponent] = entry.dict
        defaults.set(stored, forKey: Self.infoKey)
    }

    private func recency(_ url: URL) -> Date { max(info(for: url).opened ?? .distantPast, modified(url)) }

    /// Copies a PDF into the library and opens it. Works for URLs from the
    /// file importer (security-scoped) and from "Open in" (already a copy in Inbox).
    @discardableResult
    func open(importing url: URL) -> URL? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let target = uniqueTarget(for: url.lastPathComponent)
            try FileManager.default.copyItem(at: url, to: target)
            // "Open in" leaves its own copy in Documents/Inbox; it is not needed twice.
            if url.path.contains("/Inbox/") { try? FileManager.default.removeItem(at: url) }
            reload()
            opened = target
            return target
        } catch {
            lastError = error.localizedDescription
            return nil
        }
    }

    /// M5c: the paper waiting to be opened (launch, "Open in"), taken by the first window that asks —
    /// each window (scene) then keeps its own open paper.
    func takeOpened() -> URL? {
        defer { opened = nil }
        return opened
    }

    func delete(_ url: URL) {
        try? FileManager.default.removeItem(at: url)
        var stored = defaults.dictionary(forKey: Self.infoKey) ?? [:]
        stored[url.lastPathComponent] = nil
        defaults.set(stored, forKey: Self.infoKey)
        Thumbnails.shared.forget(url)
        if opened == url { opened = nil }
        reload()
    }

    private func uniqueTarget(for name: String) -> URL {
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension.isEmpty ? "pdf" : (name as NSString).pathExtension
        var candidate = folder.appendingPathComponent("\(base).\(ext)")
        var n = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            candidate = folder.appendingPathComponent("\(base) \(n).\(ext)")
            n += 1
        }
        return candidate
    }

    private func modified(_ url: URL) -> Date {
        (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }
}
