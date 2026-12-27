// TRACE 6.0 (iOS M2a): the papers the app keeps, as copies in its own
// Documents/Library folder (the reader never holds a security-scoped URL).
import CryptoKit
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
    /// 0.3: the title in the reader's language, once the first page is translated.
    var titleText: String?
    var lastPage = 0
    /// iOS polish: journal, year, citations (PaperMetrics.swift), and when an automatic lookup found nothing.
    var metrics: PaperMetrics?
    var metricsTried: Date?
    /// iOS audit: DOIs the reader said are not this paper's.
    var notThese: Set<String> = []
    /// iCloud: when the paper came into this library, and the page cache's folder for it (told by the reader page).
    var imported: Date?
    var cacheDir: String?
    /// Among the reader's favourites, and when that was last decided (two devices may disagree).
    var starred = false
    var starredAt: Date?
    /// "Translate this paper" was asked for: on from wherever it is read, also the next time it is opened.
    var follows = false

    /// The title to show: the record's, once it is known to be this paper's (clean, and in full), else the one read from the paper.
    var shownTitle: String? { verified?.title.flatMap(PaperTitle.meaningful) ?? title }

    /// What is known of the paper, once it is known to be this paper.
    var match: RecordMatch? { metrics.map { RecordMatch($0, title: title) } }
    var verified: PaperMetrics? { match == .same ? metrics : nil }

    /// Read into or translated, and not at its end: a paper to go on with.
    var isUnderWay: Bool { !ReadingProgress(self).isFinished && (lastPage > 1 || !translated.isEmpty) }

    init() {}
    init(_ dict: [String: Any]) {
        opened = (dict["opened"] as? Double).map(Date.init(timeIntervalSince1970:))
        pages = dict["pages"] as? Int ?? 0
        translated = Set(dict["translated"] as? [Int] ?? [])
        // iOS library: "ORIGINAL ARTICLE" or the journal's name, kept as a title by earlier versions, is none.
        title = (dict["title"] as? String).flatMap { PaperTitle.meaningful($0) == nil ? nil : $0 }
        titleText = dict["titleText"] as? String
        lastPage = dict["lastPage"] as? Int ?? 0
        metrics = (dict["metrics"] as? [String: Any]).flatMap(PaperMetrics.init)
        metricsTried = (dict["metricsTried"] as? Double).map(Date.init(timeIntervalSince1970:))
        notThese = Set(dict["notThese"] as? [String] ?? [])
        imported = (dict["imported"] as? Double).map(Date.init(timeIntervalSince1970:))
        cacheDir = dict["cacheDir"] as? String
        starred = dict["starred"] as? Bool ?? false
        follows = dict["follows"] as? Bool ?? false
        starredAt = (dict["starredAt"] as? Double).map(Date.init(timeIntervalSince1970:))
    }
    var dict: [String: Any] {
        var d: [String: Any] = ["pages": pages, "translated": translated.sorted(), "lastPage": lastPage]
        if let opened { d["opened"] = opened.timeIntervalSince1970 }
        if let title { d["title"] = title }
        if let titleText { d["titleText"] = titleText }
        if let metrics { d["metrics"] = metrics.dict }
        if let metricsTried { d["metricsTried"] = metricsTried.timeIntervalSince1970 }
        if !notThese.isEmpty { d["notThese"] = notThese.sorted() }
        if let imported { d["imported"] = imported.timeIntervalSince1970 }
        if let cacheDir { d["cacheDir"] = cacheDir }
        if starred { d["starred"] = true }
        if follows { d["follows"] = true }
        if let starredAt { d["starredAt"] = starredAt.timeIntervalSince1970 }
        return d
    }
}

@MainActor
final class DocumentStore: ObservableObject {
    @Published private(set) var documents: [URL] = []
    @Published private(set) var info: [String: PaperInfo] = [:]
    static let infoKey = "DuoLeaf.library"
    /// The paper the library shows open (set by an import or a launch argument).
    @Published var opened: URL?
    @Published var lastError: String?

    let folder: URL
    /// Where iOS leaves the copies it hands over ("Open in"): Documents/Inbox, beside the library.
    private let inbox: URL
    /// When each paper's file was last changed, as read by reload().
    private var added: [URL: Date] = [:]
    /// Papers whose file readFiles() has looked into.
    private var readOnce: Set<URL> = []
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
    /// `whole`: every paragraph has its translation. A page counted before that turns out to miss some is taken back.
    func noteTranslated(_ url: URL, page: Int, whole: Bool = true) {
        guard info(for: url).translated.contains(page) != whole else { return }
        update(url) { if whole { $0.translated.insert(page) } else { $0.translated.remove(page) } }
    }

    /// The paper is translated as it is read, from now on or no longer.
    func noteFollows(_ url: URL, _ on: Bool) {
        guard info(for: url).follows != on else { return }
        update(url) { $0.follows = on }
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

    static let autoMetricsKey = "DuoLeaf.autoMetrics"
    static let journalsKey = "DuoLeaf.journals"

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

    /// The title as the reader page translated it.
    func noteTitleText(_ url: URL, _ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, t.count < 400, t != info(for: url).title, info(for: url).titleText != t else { return }
        update(url) { $0.titleText = t }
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
            // Not all at once.
            try? await Task.sleep(nanoseconds: 150_000_000)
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

    /// Under a title: what is known of the paper — and known to be this paper's — else its file.
    func metaLine(for url: URL) -> PaperMeta {
        let i = info(for: url)
        let file = PaperMeta(text: PaperMeta.file(pages: i.pages, added: i.imported ?? added[url]))
        guard let m = i.verified else { return i.metrics == nil ? file : PaperMeta(text: String(localized: "论文信息待核对")) }
        var known = PaperMeta(authors: m.shortByline, journal: m.journal, numbers: m.numbers(note: m.journal.flatMap(journalNote)))
        if known.line.isEmpty { known = file }
        known.retracted = m.retracted
        return known
    }

    /// The title to show for a paper: its own, else its file's name.
    func title(of url: URL) -> String { info(for: url).shownTitle ?? url.deletingPathExtension().lastPathComponent }

    func setStarred(_ url: URL, _ on: Bool) {
        guard info(for: url).starred != on else { return }
        update(url) {
            $0.starred = on
            $0.starredAt = Date()
        }
        changed?()
    }

    /// The length and the title of papers never opened (or whose title was none), from their files, off the main
    /// thread; a file that gives none is not read again until the next launch.
    func readFiles() async {
        for url in documents where !readOnce.contains(url) && (info(for: url).pages == 0 || info(for: url).title == nil) {
            if Task.isCancelled { return }
            let (pages, title) = await Task.detached(priority: .utility) { () -> (Int, String?) in
                guard let pdf = PDFDocument(url: url) else { return (0, nil) }
                return (pdf.pageCount, PaperTitle.find(in: pdf))
            }.value
            readOnce.insert(url)
            // Opened or deleted meanwhile: what the reader page found stands.
            guard documents.contains(url) else { continue }
            let now = info(for: url), length = now.pages == 0 && pages > 0, named = now.title == nil && title != nil
            if length || named {
                update(url) {
                    if length { $0.pages = pages }
                    if named { $0.title = title }
                }
            }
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

    /// Read last, or else brought in last. The file's own date only where nothing was noted: a copy made by iCloud or a
    /// restored backup is new as a file, not as a paper.
    private func recency(_ url: URL) -> Date {
        let i = info(for: url)
        return max(i.opened ?? .distantPast, i.imported ?? added[url] ?? .distantPast)
    }

    /// The sample paper that comes with the app, with its translations (src/web/demo.ts).
    @discardableResult
    func openSample() -> URL? {
        guard let url = Bundle.main.url(forResource: "demo", withExtension: "pdf", subdirectory: "Web") else { return nil }
        return open(importing: url, as: "DuoLeaf Sample.pdf")
    }

    /// Copies a PDF into the library and opens it. Works for URLs from the
    /// file importer (security-scoped) and from "Open in" (already a copy in Inbox).
    @discardableResult
    func open(importing url: URL, as name: String? = nil) -> URL? {
        do {
            let known = Set(documents)
            let target = try copy(url, as: name)
            // Here already: the reader comes back to it.
            if known.contains(target) { noteOpened(target) }
            reload()
            changed?()
            opened = target
            return target
        } catch {
            lastError = error.localizedDescription
            return nil
        }
    }

    /// The copy in the library: a new one, or the one that is there with the same content, whatever its name.
    private func copy(_ url: URL, as name: String? = nil) throws -> URL {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if let same = existing(like: url) {
            if isOwnInbox(url) { try? FileManager.default.removeItem(at: url) }
            return same
        }
        let target = uniqueTarget(for: name ?? url.lastPathComponent)
        try FileManager.default.copyItem(at: url, to: target)
        // "Open in" leaves its own copy in Documents/Inbox; it is not needed twice.
        if isOwnInbox(url) { try? FileManager.default.removeItem(at: url) }
        update(target) { $0.imported = Date() }
        return target
    }

    /// A paper already here with the same bytes. Only files of the same length are read; one too short to be a paper is not compared.
    private func existing(like url: URL) -> URL? {
        let size = { (u: URL) in (try? FileManager.default.attributesOfItem(atPath: u.path)[.size] as? Int) ?? 0 }
        let length = size(url)
        guard length >= 512 else { return nil }
        let papers = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? [])
            .filter { $0.pathExtension.lowercased() == "pdf" && size($0) == length }
        guard !papers.isEmpty, let own = Self.digest(url) else { return nil }
        guard let same = papers.first(where: { Self.digest($0) == own }) else { return nil }
        // As the library names it: the same file may come back under another spelling of its path.
        return documents.first { $0.lastPathComponent == same.lastPathComponent } ?? folder.appendingPathComponent(same.lastPathComponent)
    }

    private static func digest(_ url: URL) -> SHA256.Digest? {
        (try? Data(contentsOf: url, options: .mappedIfSafe)).map { SHA256.hash(data: $0) }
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
