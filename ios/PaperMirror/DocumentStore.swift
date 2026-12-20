// TRACE 6.0 (iOS M2a): the papers the app keeps, as copies in its own
// Documents/Library folder (the reader never holds a security-scoped URL).
import Foundation

@MainActor
final class DocumentStore: ObservableObject {
    @Published private(set) var documents: [URL] = []
    /// The paper the library shows open (set by an import or a launch argument).
    @Published var opened: URL?
    @Published var lastError: String?

    let folder: URL

    /// `folder` and `arguments` are for tests; the app uses Documents/Library and its launch arguments.
    init(folder: URL? = nil, arguments: [String] = ProcessInfo.processInfo.arguments) {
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
        let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles])) ?? []
        documents = items
            .filter { $0.pathExtension.lowercased() == "pdf" }
            .sorted { modified($0) > modified($1) }
    }

    /// Copies a PDF into the library and opens it. Works for URLs from the
    /// file importer (security-scoped) and from "Open in" (already a copy in Inbox).
    func open(importing url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let target = uniqueTarget(for: url.lastPathComponent)
            try FileManager.default.copyItem(at: url, to: target)
            // "Open in" leaves its own copy in Documents/Inbox; it is not needed twice.
            if url.path.contains("/Inbox/") { try? FileManager.default.removeItem(at: url) }
            reload()
            opened = target
        } catch {
            lastError = error.localizedDescription
        }
    }

    func delete(_ url: URL) {
        try? FileManager.default.removeItem(at: url)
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
