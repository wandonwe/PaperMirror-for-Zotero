// iOS: the library in the reader's own iCloud. The papers in the app's folder stay the
// ones it works with (offline, and with sync off, nothing changes); this keeps a
// second set in the app's iCloud container and brings the two together, file by file:
//   Papers/<id>.pdf            the PDF; its id is the SHA-256 of its contents
//   Records/<id>.json          name, where the reader is, title, details; or that it was deleted
//   Translations/<id>/<file>   the page cache's files, so a page paid for on one device is there on the other
// A paper is deleted elsewhere only when the reader deleted it: a file that is merely
// missing is brought back, never taken as a deletion. API keys and settings are not here.
import CryptoKit
import Foundation

/// One paper's record as the devices share it.
struct SyncRecord: Equatable {
    var id: String
    var name: String
    var info: PaperInfo
    /// When a reader last deleted the paper.
    var deleted: Date?
    /// Deleted, and not read or added again since.
    var gone: Bool { deleted.map { $0 >= max(info.imported ?? .distantPast, info.opened ?? .distantPast) } ?? false }

    init(id: String, name: String, info: PaperInfo, deleted: Date? = nil) {
        self.id = id
        self.name = name
        self.info = info
        self.deleted = deleted
    }

    init?(_ data: Data) {
        guard let d = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = d["id"] as? String, SyncEngine.isID(id), let name = d["name"] as? String else { return nil }
        self.init(id: id, name: name, info: PaperInfo(d["info"] as? [String: Any] ?? [:]), deleted: (d["deleted"] as? Double).map(Date.init(timeIntervalSince1970:)))
    }

    var data: Data {
        var d: [String: Any] = ["version": 1, "id": id, "name": name, "info": info.dict]
        if let deleted { d["deleted"] = deleted.timeIntervalSince1970 }
        return (try? JSONSerialization.data(withJSONObject: d, options: [.sortedKeys])) ?? Data()
    }

    /// Two devices' records of one paper as one; the order does not matter.
    func merged(with other: SyncRecord) -> SyncRecord {
        var r = self
        r.name = min(name, other.name)
        r.info = info.merged(with: other.info)
        r.deleted = [deleted, other.deleted].compactMap { $0 }.max()
        return r
    }
}

extension PaperInfo {
    func sameAsWritten(as other: PaperInfo) -> Bool { (dict as NSDictionary).isEqual(to: other.dict) }

    /// What two devices know of a paper, as one: the later reader's place, every page translated on either.
    func merged(with other: PaperInfo) -> PaperInfo {
        let mine = opened ?? .distantPast, theirs = other.opened ?? .distantPast
        let first = mine != theirs ? mine > theirs : lastPage >= other.lastPage
        let later = first ? self : other, earlier = first ? other : self
        var r = later
        r.pages = max(pages, other.pages)
        r.translated = translated.union(other.translated)
        r.title = later.title ?? earlier.title
        r.titleText = later.titleText ?? earlier.titleText
        r.cacheDir = later.cacheDir ?? earlier.cacheDir
        r.notThese = notThese.union(other.notThese)
        // A favourite as decided last.
        let star = (starredAt ?? .distantPast) >= (other.starredAt ?? .distantPast) ? self : other
        r.starred = star.starred
        r.starredAt = star.starredAt
        r.imported = [imported, other.imported].compactMap { $0 }.max()
        r.metricsTried = [metricsTried, other.metricsTried].compactMap { $0 }.max()
        // The record the reader confirmed, else the one asked for last; never one refused on either device.
        r.metrics = [metrics, other.metrics].compactMap { $0 }.filter { !r.notThese.contains($0.doi.lowercased()) }
            .max { ($0.confirmed ? 1 : 0, $0.fetched) < ($1.confirmed ? 1 : 0, $1.fetched) }
        return r
    }
}

struct LocalPaper {
    let url: URL
    let info: PaperInfo
}

/// What a pass changed on this device, for the library to take up.
struct SyncOutcome {
    /// Papers that came in (already in the library folder), by file name.
    var added: [String: PaperInfo] = [:]
    /// Papers whose record another device added to.
    var updated: [String: PaperInfo] = [:]
    /// Papers deleted on another device (their files are gone from the library folder).
    var removed: [String] = []
    /// Files iCloud has not brought to this device yet (asked for).
    var waiting = 0
    /// Papers that could not be read or written this time.
    var failed = 0
}

actor SyncEngine {
    /// What this device remembers of a file, so it is not read through again and a deletion can be told from a loss.
    private struct Known: Codable, Equatable {
        var id: String
        var size: Int
        var modified: Double
        /// Its record has been written or read: from here on a deletion elsewhere applies here.
        var synced: Bool
    }
    private struct Memory: Codable {
        var files: [String: Known] = [:]
        /// Papers deleted here whose record does not say so yet.
        var deleted: [String: Double] = [:]
    }

    private let remote: URL
    private let library: URL
    private let cache: URL
    private let memoryFile: URL
    private var memory: Memory
    private let files = FileManager.default

    /// `remote`: the iCloud container (any folder, in tests); `cache`: the page cache's root; `memory`: this device's notes.
    init(remote: URL, library: URL, cache: URL, memory: URL) {
        self.remote = remote
        self.library = library
        self.cache = cache
        memoryFile = memory
        self.memory = (try? Data(contentsOf: memory)).flatMap { try? JSONDecoder().decode(Memory.self, from: $0) } ?? Memory()
    }

    static func isID(_ s: String) -> Bool { s.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil }
    /// A folder of the page cache, by its plain name.
    static func isPlain(_ s: String) -> Bool { !s.hasPrefix(".") && s.range(of: #"^[A-Za-z0-9._-]{1,200}$"#, options: .regularExpression) != nil }

    private var papers: URL { remote.appendingPathComponent("Papers", isDirectory: true) }
    private var records: URL { remote.appendingPathComponent("Records", isDirectory: true) }
    private func translations(_ id: String) -> URL { remote.appendingPathComponent("Translations", isDirectory: true).appendingPathComponent(id, isDirectory: true) }

    /// The reader deleted a paper on this device (its file is gone or about to go).
    func noteDeleted(_ name: String, at date: Date = Date()) {
        guard let known = memory.files.removeValue(forKey: name) else { return }
        // Another copy of the same PDF is still in the library: the paper is not deleted.
        if known.synced, !memory.files.values.contains(where: { $0.id == known.id }) { memory.deleted[known.id] = date.timeIntervalSince1970 }
        save()
    }

    /// Brings the two sides together once. `open`: papers being read now, which are not taken away under the reader.
    func pass(_ local: [LocalPaper], open: Set<String> = []) throws -> SyncOutcome {
        var out = SyncOutcome()
        for folder in [papers, records] { try files.createDirectory(at: folder, withIntermediateDirectories: true) }

        // What this device has: by content, the first of two copies of one PDF standing for both.
        var mine: [String: LocalPaper] = [:]
        var present: Set<String> = []
        for paper in local {
            let name = paper.url.lastPathComponent
            guard files.fileExists(atPath: paper.url.path) else { continue }
            present.insert(name)
            guard let id = identify(paper.url) else { out.failed += 1; continue }
            if mine[id] == nil { mine[id] = paper }
        }
        // Gone without a word (not deleted by the reader): forgotten, so it comes back like a new one.
        memory.files = memory.files.filter { present.contains($0.key) }

        // What the devices share.
        var shared: [String: SyncRecord] = [:]
        var unread: Set<String> = []
        for file in names(in: records) where file.hasSuffix(".json") {
            let url = records.appendingPathComponent(file)
            guard ready(url) else {
                out.waiting += 1
                unread.insert(String(file.prefix(64)))
                continue
            }
            guard let record = readRecord(url) else { out.failed += 1; unread.insert(String(file.prefix(64))); continue }
            shared[record.id] = shared[record.id].map { $0.merged(with: record) } ?? record
            // Two devices began the same record at once and iCloud kept both ("… 2.json"): one is enough.
            if file != "\(record.id).json", let one = shared[record.id], (try? write(one.data, to: records.appendingPathComponent("\(record.id).json"))) != nil { remove(url) }
        }

        for (id, when) in memory.deleted where !unread.contains(id) {
            guard mine[id] == nil else { memory.deleted[id] = nil; continue } // added again since
            var record = shared[id] ?? SyncRecord(id: id, name: "", info: PaperInfo())
            record.deleted = max(record.deleted ?? .distantPast, Date(timeIntervalSince1970: when))
            guard (try? write(record.data, to: records.appendingPathComponent("\(id).json"))) != nil else { out.failed += 1; continue }
            shared[id] = record
            memory.deleted[id] = nil
            guard record.gone else { continue } // read on another device since: it comes back
            remove(papers.appendingPathComponent("\(id).pdf"))
            remove(translations(id))
        }

        for (id, paper) in mine where !unread.contains(id) {
            let name = paper.url.lastPathComponent
            do {
                var record = shared[id] ?? SyncRecord(id: id, name: name, info: paper.info)
                record.info = record.info.merged(with: paper.info)
                if record.gone {
                    if memory.files[name]?.synced == true {
                        if open.contains(name) { continue } // once the reader has left it
                        try files.removeItem(at: paper.url)
                        memory.files[name] = nil
                        out.removed.append(name)
                        continue
                    }
                    record.info.imported = Date() // never shared from here: this copy is not the one deleted
                }
                let pdf = papers.appendingPathComponent("\(id).pdf")
                if !exists(pdf) { try copy(paper.url, to: pdf) }
                // Compared as written: a date read back is not the last bit the same, and each pass would write again.
                if record.data != shared[id]?.data { try write(record.data, to: records.appendingPathComponent("\(id).json")) }
                if !record.info.sameAsWritten(as: paper.info) { out.updated[name] = record.info }
                memory.files[name]?.synced = true
                out.waiting += shareTranslations(id, dir: record.info.cacheDir)
            } catch { out.failed += 1 }
        }

        for (id, record) in shared where mine[id] == nil && !record.gone && memory.deleted[id] == nil {
            let pdf = papers.appendingPathComponent("\(id).pdf")
            guard exists(pdf) else { continue } // still on its way from the other device
            guard ready(pdf) else { out.waiting += 1; continue }
            do {
                let target = free(record.name)
                try copy(pdf, to: target)
                guard identify(target) == id else {
                    try? files.removeItem(at: target)
                    memory.files[target.lastPathComponent] = nil
                    out.failed += 1
                    continue
                }
                memory.files[target.lastPathComponent]?.synced = true
                out.added[target.lastPathComponent] = record.info
                out.waiting += shareTranslations(id, dir: record.info.cacheDir)
            } catch { out.failed += 1 }
        }
        save()
        return out
    }

    // MARK: parts

    /// The page cache's files of a paper, on both sides; the later of two versions of a page wins. Returns those on their way.
    private func shareTranslations(_ id: String, dir: String?) -> Int {
        guard let dir, Self.isPlain(dir) else { return 0 }
        let here = cache.appendingPathComponent(dir, isDirectory: true), there = translations(id)
        let own = Set(names(in: here).filter { $0.hasSuffix(".json") && Self.isPlain($0) }), theirs = Set(names(in: there).filter { $0.hasSuffix(".json") && Self.isPlain($0) })
        guard !own.isEmpty || !theirs.isEmpty else { return 0 }
        var waiting = 0
        for name in own.union(theirs) {
            let a = here.appendingPathComponent(name), b = there.appendingPathComponent(name)
            if !theirs.contains(name) { try? copy(a, to: b); continue }
            guard ready(b) else { waiting += 1; continue }
            if !own.contains(name) { try? copy(b, to: a); continue }
            let x = stat(a), y = stat(b)
            if x.size == y.size { continue }
            if x.modified > y.modified { try? copy(a, to: b) } else { try? copy(b, to: a) }
        }
        return waiting
    }

    private func stat(_ url: URL) -> (size: Int, modified: Double) {
        let a = try? files.attributesOfItem(atPath: url.path)
        return ((a?[.size] as? NSNumber)?.intValue ?? -1, (a?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0)
    }

    /// The paper's id, read through only when the file changed.
    private func identify(_ url: URL) -> String? {
        let name = url.lastPathComponent, now = stat(url)
        if let known = memory.files[name], known.size == now.size, known.modified == now.modified { return known.id }
        guard let id = Self.hash(url) else { return nil }
        memory.files[name] = Known(id: id, size: now.size, modified: now.modified, synced: false)
        return id
    }

    static func hash(_ url: URL) -> String? {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        var sha = SHA256()
        while true {
            guard let more = try? autoreleasepool(invoking: { () throws -> Bool in
                guard let data = try handle.read(upToCount: 1 << 20), !data.isEmpty else { return false }
                sha.update(data: data)
                return true
            }) else { return nil }
            if !more { break }
        }
        return sha.finalize().map { String(format: "%02x", $0) }.joined()
    }

    /// The names in a folder; one not on this device yet may be listed as ".name.icloud".
    private func names(in folder: URL) -> [String] {
        ((try? files.contentsOfDirectory(atPath: folder.path)) ?? []).map {
            $0.hasPrefix(".") && $0.hasSuffix(".icloud") ? String($0.dropFirst().dropLast(7)) : $0
        }.filter { !$0.hasPrefix(".") }
    }

    private func placeholder(_ url: URL) -> URL { url.deletingLastPathComponent().appendingPathComponent(".\(url.lastPathComponent).icloud") }
    private func exists(_ url: URL) -> Bool { files.fileExists(atPath: url.path) || files.fileExists(atPath: placeholder(url).path) }

    /// Whether a file's contents are on this device; asks iCloud for them if not.
    private func ready(_ url: URL) -> Bool {
        let fresh = URL(fileURLWithPath: url.path) // no remembered values
        let status = try? fresh.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]).ubiquitousItemDownloadingStatus
        if files.fileExists(atPath: url.path), status == nil || status == .current { return true }
        try? files.startDownloadingUbiquitousItem(at: url)
        return false
    }

    private func readRecord(_ url: URL) -> SyncRecord? {
        guard var record = read(url).flatMap(SyncRecord.init) else { return nil }
        // Changed on two devices at once: both versions count.
        let conflicts = NSFileVersion.unresolvedConflictVersionsOfItem(at: url) ?? []
        guard !conflicts.isEmpty else { return record }
        for version in conflicts { if let other = (try? Data(contentsOf: version.url)).flatMap(SyncRecord.init), other.id == record.id { record = record.merged(with: other) } }
        guard (try? write(record.data, to: url)) != nil else { return record }
        for version in conflicts { version.isResolved = true }
        try? NSFileVersion.removeOtherVersionsOfItem(at: url)
        return record
    }

    private func read(_ url: URL) -> Data? {
        var data: Data?
        NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: nil) { data = try? Data(contentsOf: $0) }
        return data
    }

    private func coordinated(_ url: URL, _ options: NSFileCoordinator.WritingOptions, _ body: (URL) throws -> Void) throws {
        var refused: NSError?
        var failure: Error?
        NSFileCoordinator().coordinate(writingItemAt: url, options: options, error: &refused) { u in
            do { try body(u) } catch { failure = error }
        }
        if let e = refused ?? failure { throw e }
    }

    private func write(_ data: Data, to url: URL) throws {
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try coordinated(url, .forReplacing) { try data.write(to: $0, options: .atomic) }
    }

    /// Complete or not at all: copied beside the target first.
    private func copy(_ from: URL, to url: URL) throws {
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let part = files.temporaryDirectory.appendingPathComponent("sync-\(UUID().uuidString)")
        defer { try? files.removeItem(at: part) }
        try files.copyItem(at: from, to: part)
        try coordinated(url, .forReplacing) { u in
            if files.fileExists(atPath: u.path) { _ = try files.replaceItemAt(u, withItemAt: part) } else { try files.moveItem(at: part, to: u) }
        }
    }

    private func remove(_ url: URL) {
        guard exists(url) else { return }
        try? coordinated(url, .forDeleting) { try files.removeItem(at: $0) }
    }

    /// A name not taken in the library; the record's, without anything that is a path.
    private func free(_ name: String) -> URL {
        let plain = (name as NSString).lastPathComponent
        let base = plain.lowercased().hasSuffix(".pdf") && plain.count > 4 && !plain.hasPrefix(".") ? String(plain.dropLast(4)) : "paper"
        var url = library.appendingPathComponent("\(base).pdf"), n = 2
        while files.fileExists(atPath: url.path) {
            url = library.appendingPathComponent("\(base) \(n).pdf")
            n += 1
        }
        return url
    }

    private func save() {
        try? files.createDirectory(at: memoryFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? JSONEncoder().encode(memory).write(to: memoryFile, options: .atomic)
    }
}
