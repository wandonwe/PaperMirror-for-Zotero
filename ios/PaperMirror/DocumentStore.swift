// TRACE 6.0 (iOS M2a): the papers the app keeps, as copies in its own
// Documents/Library folder (the reader never holds a security-scoped URL).
import Foundation
import PDFKit

/// M4d: what the library shows about a paper: when it was last read, its page
/// count and which pages are translated (kept by file name in UserDefaults).
struct PaperInfo: Equatable {
    var opened: Date?
    var pages = 0
    var translated: Set<Int> = []
    /// M5b: the paper's title (metadata, else its first title block) and the page last read.
    var title: String?
    var lastPage = 0
    /// iOS polish: journal, year, citations (PaperMetrics.swift), and when an automatic lookup found nothing.
    var metrics: PaperMetrics?
    var metricsTried: Date?
    /// iOS audit: DOIs the reader said are not this paper's.
    var notThese: Set<String> = []
    /// iCloud: when the paper came into this library, and the page cache's folder for it (told by the reader page).
    var imported: Date?
    var cacheDir: String?

    /// What is known of the paper, once it is known to be this paper.
    var match: RecordMatch? { metrics.map { RecordMatch($0, title: title) } }
    var verified: PaperMetrics? { match == .same ? metrics : nil }

    init() {}
    init(_ dict: [String: Any]) {
        opened = (dict["opened"] as? Double).map(Date.init(timeIntervalSince1970:))
        pages = dict["pages"] as? Int ?? 0
        translated = Set(dict["translated"] as? [Int] ?? [])
        // iOS library: "ORIGINAL ARTICLE", kept as a title by earlier versions, is none.
        title = (dict["title"] as? String).flatMap { SectionLabel.matches($0) ? nil : $0 }
        lastPage = dict["lastPage"] as? Int ?? 0
        metrics = (dict["metrics"] as? [String: Any]).flatMap(PaperMetrics.init)
        metricsTried = (dict["metricsTried"] as? Double).map(Date.init(timeIntervalSince1970:))
        notThese = Set(dict["notThese"] as? [String] ?? [])
        imported = (dict["imported"] as? Double).map(Date.init(timeIntervalSince1970:))
        cacheDir = dict["cacheDir"] as? String
    }
    var dict: [String: Any] {
        var d: [String: Any] = ["pages": pages, "translated": translated.sorted(), "lastPage": lastPage]
        if let opened { d["opened"] = opened.timeIntervalSince1970 }
        if let title { d["title"] = title }
        if let metrics { d["metrics"] = metrics.dict }
        if let metricsTried { d["metricsTried"] = metricsTried.timeIntervalSince1970 }
        if !notThese.isEmpty { d["notThese"] = notThese.sorted() }
        if let imported { d["imported"] = imported.timeIntervalSince1970 }
        if let cacheDir { d["cacheDir"] = cacheDir }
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
    /// Where iOS leaves the copies it hands over ("Open in"): Documents/Inbox, beside the library.
    private let inbox: URL
    /// When each paper's file was last changed, as read by reload().
    private var added: [URL: Date] = [:]
    private let defaults: UserDefaults

    /// `folder`, `arguments` and `defaults` are for tests; the app uses Documents/Library, its launch arguments and the standard defaults.
    init(folder: URL? = nil, arguments: [String] = ProcessInfo.processInfo.arguments, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.folder = folder ?? docs.appendingPathComponent("Library", isDirectory: true)
        inbox = self.folder.deletingLastPathComponent().appendingPathComponent("Inbox", isDirectory: true)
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
        let papers = items.filter { $0.pathExtension.lowercased() == "pdf" }
        added = Dictionary(papers.map { ($0, modified($0)) }, uniquingKeysWith: { a, _ in a })
        documents = inOrder(papers)
    }

    /// Most recently read first; papers never opened by when they were added.
    private func inOrder(_ papers: [URL]) -> [URL] { papers.sorted { recency($0) > recency($1) } }

    func info(for url: URL) -> PaperInfo { info[url.lastPathComponent] ?? PaperInfo() }

    /// The reader opened a paper (and knows its page count).
    func noteOpened(_ url: URL, pages: Int? = nil) {
        update(url) {
            $0.opened = Date()
            if let pages, pages > 0 { $0.pages = pages }
        }
        // iOS audit: first in the library when the reader comes back to it.
        let order = inOrder(documents)
        if order != documents { documents = order }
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

    // MARK: iOS polish — what is known about the papers

    static let autoMetricsKey = "PaperMirror.autoMetrics"
    static let journalsKey = "PaperMirror.journals"

    /// Asks OpenAlex about a paper, by the DOI given or the one printed on it.
    func lookUp(_ url: URL, doi: String? = nil, session: URLSession = .shared) async throws {
        let id: String
        if let doi {
            guard let clean = DOIFinder.clean(doi) else { throw MetricsError.noDOI }
            id = clean
        } else {
            guard let found = await Task.detached(operation: { DOIFinder.find(file: url) }).value, !info(for: url).notThese.contains(found.lowercased()) else { throw MetricsError.noDOI }
            id = found
        }
        var metrics = try await OpenAlex.fetch(doi: id, session: session)
        let title = metrics.title
        metrics.printed = await Task.detached(operation: { RecordMatch.isPrinted(title, onFirstPage: DOIFinder.firstPage(url)) }).value
        if let before = info(for: url).metrics, before.doi == metrics.doi { metrics.confirmed = before.confirmed }
        // Deleted meanwhile: nothing to keep.
        guard documents.contains(url) else { return }
        update(url) {
            $0.metrics = metrics
            $0.metricsTried = nil
        }
    }

    /// iOS audit: the reader's word on a record whose title is not clearly the paper's.
    func confirmRecord(_ url: URL) { update(url) { $0.metrics?.confirmed = true } }
    func dropRecord(_ url: URL) {
        update(url) {
            if let doi = $0.metrics?.doi { $0.notThese.insert(doi.lowercased()) }
            $0.metrics = nil
            $0.metricsTried = Date()
        }
    }

    /// The automatic lookup's list: never asked, or asked a month ago; one that found nothing waits a week.
    func papersToLookUp(now: Date = Date()) -> [URL] {
        documents.filter { url in
            let i = info(for: url)
            if let tried = i.metricsTried, now.timeIntervalSince(tried) < 7 * 86400 { return false }
            guard let m = i.metrics else { return true }
            return now.timeIntervalSince(m.fetched) > 30 * 86400
        }
    }

    /// One after another; stops when the service cannot be reached.
    func lookUpAll() async {
        for url in papersToLookUp() {
            if Task.isCancelled { return }
            do { try await lookUp(url, doi: info(for: url).metrics?.doi) } catch MetricsError.network { return } catch MetricsError.busy { return } catch {
                if documents.contains(url) { update(url) { $0.metricsTried = Date() } }
            }
        }
    }

    func journalNote(_ journal: String) -> JournalNote? {
        guard let d = defaults.dictionary(forKey: Self.journalsKey)?[journal.lowercased()] as? [String: String] else { return nil }
        return JournalNote(impactFactor: d["if"] ?? "", quartile: d["quartile"] ?? "")
    }

    func setJournalNote(_ journal: String, _ note: JournalNote) {
        guard note != journalNote(journal) ?? JournalNote() else { return }
        var all = defaults.dictionary(forKey: Self.journalsKey) ?? [:]
        let clean = JournalNote(impactFactor: note.impactFactor.trimmingCharacters(in: .whitespaces), quartile: note.quartile.trimmingCharacters(in: .whitespaces))
        all[journal.lowercased()] = clean.isEmpty ? nil : ["if": clean.impactFactor, "quartile": clean.quartile]
        defaults.set(all, forKey: Self.journalsKey)
        objectWillChange.send()
    }

    /// Authors, journal, year and numbers in one line, if they are known — and known to be this paper's.
    func metricsLine(for url: URL) -> String? {
        let known = info(for: url)
        guard known.metrics != nil else { return nil }
        guard let m = known.verified else { return String(localized: "论文信息待核对") }
        let line = m.line(note: m.journal.flatMap(journalNote))
        return line.isEmpty ? nil : line
    }

    /// The line under a title: what is known of the paper, else its file.
    func metaLine(for url: URL) -> PaperMeta {
        let i = info(for: url)
        let file = PaperMeta.file(pages: i.pages, added: i.imported ?? added[url])
        return PaperMeta(text: metricsLine(for: url) ?? file, retracted: i.verified?.retracted ?? false)
    }

    /// The length of papers never opened, read from their files off the main thread, once.
    func countPages() async {
        for url in documents where info(for: url).pages == 0 {
            if Task.isCancelled { return }
            let pages = await Task.detached(priority: .utility) { PDFDocument(url: url)?.pageCount ?? 0 }.value
            // Opened or deleted meanwhile: nothing to add.
            if pages > 0, documents.contains(url), info(for: url).pages == 0 { update(url) { $0.pages = pages } }
        }
    }

    /// M5b: several PDFs at once (dropped on the library, or picked): whether any came in. The library is read
    /// again once, and what could not be copied is named.
    @discardableResult
    func importAll(_ urls: [URL]) -> Bool {
        let pdfs = urls.filter { $0.pathExtension.lowercased() == "pdf" }
        guard !pdfs.isEmpty else { return false }
        let failed = pdfs.filter { (try? copy($0)) == nil }.map(\.lastPathComponent)
        reload()
        changed?()
        if !failed.isEmpty {
            let names = failed.prefix(5).formatted(.list(type: .and))
            lastError = String(localized: "导入了 \(pdfs.count - failed.count) 篇，\(failed.count) 篇没有成功：\(names)")
        }
        return failed.count < pdfs.count
    }

    private func update(_ url: URL, _ change: (inout PaperInfo) -> Void) {
        var entry = info(for: url)
        change(&entry)
        info[url.lastPathComponent] = entry
        var stored = defaults.dictionary(forKey: Self.infoKey) ?? [:]
        stored[url.lastPathComponent] = entry.dict
        defaults.set(stored, forKey: Self.infoKey)
    }

    private func recency(_ url: URL) -> Date { max(info(for: url).opened ?? .distantPast, added[url] ?? .distantPast) }

    /// Copies a PDF into the library and opens it. Works for URLs from the
    /// file importer (security-scoped) and from "Open in" (already a copy in Inbox).
    @discardableResult
    func open(importing url: URL) -> URL? {
        do {
            let target = try copy(url)
            reload()
            changed?()
            opened = target
            return target
        } catch {
            lastError = error.localizedDescription
            return nil
        }
    }

    private func copy(_ url: URL) throws -> URL {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let target = uniqueTarget(for: url.lastPathComponent)
        try FileManager.default.copyItem(at: url, to: target)
        // "Open in" leaves its own copy in Documents/Inbox; it is not needed twice.
        if isOwnInbox(url) { try? FileManager.default.removeItem(at: url) }
        update(target) { $0.imported = Date() }
        return target
    }

    /// iOS audit: only the app's own Documents/Inbox. A folder of the reader's may be called Inbox too, and its file is the original.
    private func isOwnInbox(_ url: URL) -> Bool {
        url.resolvingSymlinksInPath().deletingLastPathComponent().path == inbox.resolvingSymlinksInPath().path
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
        deleted?(url.lastPathComponent)
    }

    // MARK: iCloud (LibrarySync.swift)

    /// Papers open in a window: a deletion on another device waits until they are closed.
    private(set) var reading: [String: Int] = [:]
    /// Something worth sharing changed; the reader deleted a paper.
    var changed: (() -> Void)?
    var deleted: ((String) -> Void)?

    func beginReading(_ url: URL) { reading[url.lastPathComponent, default: 0] += 1 }
    func endReading(_ url: URL) {
        let n = (reading[url.lastPathComponent] ?? 1) - 1
        reading[url.lastPathComponent] = n > 0 ? n : nil
        changed?()
    }

    /// The reader page's folder in the page cache.
    func noteCacheDir(_ url: URL, _ dir: String) {
        guard info(for: url).cacheDir != dir else { return }
        update(url) { $0.cacheDir = dir }
    }

    /// Takes up what another device added, changed or deleted (the files are already in place).
    func take(_ outcome: SyncOutcome) {
        guard !(outcome.added.isEmpty && outcome.updated.isEmpty && outcome.removed.isEmpty) else { return }
        var stored = defaults.dictionary(forKey: Self.infoKey) ?? [:]
        for (name, news) in outcome.added { stored[name] = news.dict }
        for (name, news) in outcome.updated {
            // Read on in the meantime: what this device knows now counts too.
            stored[name] = news.merged(with: info[name] ?? PaperInfo()).dict
        }
        for name in outcome.removed {
            stored[name] = nil
            Thumbnails.shared.forget(folder.appendingPathComponent(name))
        }
        defaults.set(stored, forKey: Self.infoKey)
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
