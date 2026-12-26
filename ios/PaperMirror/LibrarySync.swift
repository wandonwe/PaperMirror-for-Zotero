// iOS: when the library and the reader's iCloud are brought together (SyncEngine.swift
// does it): on opening the app, after an import, a deletion or a reading, when iCloud
// reports news, and once more on leaving. Off until the reader turns it on. A build
// without the iCloud capability has no container and does not offer it.
import Combine
import SwiftUI
import UIKit

@MainActor
final class LibrarySync: ObservableObject {
    enum Status: Equatable {
        case off
        /// Not signed in to iCloud, or iCloud Drive is off for the app.
        case unavailable
        case working
        /// Up to date but for this many files iCloud is still bringing.
        case waiting(Int)
        case done(Date)
        /// This many papers could not be read or written.
        case failed(Int)
    }

    static let key = "PaperMirror.iCloud"
    /// The container in this build's Info.plist, if it was built with one (Config/Local.xcconfig).
    nonisolated static var container: String? {
        (Bundle.main.object(forInfoDictionaryKey: "PMCloudContainer") as? String).flatMap { $0.hasPrefix("iCloud.") ? $0 : nil }
    }
    static var offered: Bool { container != nil }

    @Published private(set) var status: Status = .off
    @Published private(set) var isOn: Bool

    private let store: DocumentStore
    private let defaults: UserDefaults
    private let find: () async -> URL?
    private let cache: URL
    private let memory: URL
    private var engine: SyncEngine?
    private var due: Task<Void, Never>?
    private var running = false
    private var again = false
    private let query = NSMetadataQuery()
    private var watching: [NSObjectProtocol] = []

    /// `find`, `data` are for tests; the app looks for its iCloud container and keeps its notes with its data.
    init(store: DocumentStore, defaults: UserDefaults = .standard, data: URL = NativeBridge.defaultDataDir(), find: (() async -> URL?)? = nil) {
        self.store = store
        self.defaults = defaults
        cache = data.appendingPathComponent("bilingual-reader/cache", isDirectory: true)
        memory = data.appendingPathComponent("sync.json")
        // The first call can take a while: never on the main thread.
        self.find = find ?? { await Task.detached { LibrarySync.container.flatMap { FileManager.default.url(forUbiquityContainerIdentifier: $0) } }.value }
        isOn = defaults.bool(forKey: Self.key) && (find != nil || Self.offered)
        store.changed = { [weak self] in self?.soon(3) }
        store.deleted = { [weak self] name in self?.noteDeleted(name) }
    }

    func turn(_ on: Bool) {
        guard on != isOn else { return }
        isOn = on
        defaults.set(on, forKey: Self.key)
        if on { soon(0) } else { stop() }
    }

    private func stop() {
        due?.cancel()
        due = nil
        query.stop()
        for observer in watching { NotificationCenter.default.removeObserver(observer) }
        watching = []
        engine = nil
        status = .off
    }

    /// A pass in so many seconds; asked again meanwhile, one pass answers both.
    func soon(_ seconds: Double) {
        guard isOn else { return }
        due?.cancel()
        due = Task { [weak self] in
            if seconds > 0 { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
            if !Task.isCancelled { await self?.pass() }
        }
    }

    /// On leaving the app: the place just read reaches the other devices.
    func leaving() {
        guard isOn else { return }
        var id = UIBackgroundTaskIdentifier.invalid
        id = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(id) }
        let asked = id
        Task {
            await pass()
            UIApplication.shared.endBackgroundTask(asked)
        }
    }

    private func noteDeleted(_ name: String) {
        guard isOn else { return }
        Task {
            // Also right after the app opened, before the first pass.
            await connect()?.noteDeleted(name)
            soon(1)
        }
    }

    private func connect() async -> SyncEngine? {
        if let engine { return engine }
        guard let container = await find(), isOn else { return nil }
        if let engine { return engine }
        let made = SyncEngine(remote: container, library: store.folder, cache: cache, memory: memory)
        engine = made
        watch()
        return made
    }

    func pass() async {
        guard isOn else { return }
        if running { again = true; return }
        running = true
        defer { running = false }
        repeat {
            again = false
            guard let engine = await connect() else {
                if isOn { status = .unavailable }
                return
            }
            if status != .working { status = .working }
            let papers = store.documents.map { LocalPaper(url: $0, info: store.info(for: $0)) }
            do {
                let outcome = try await engine.pass(papers, open: Set(store.reading.keys))
                store.take(outcome)
                guard isOn else { return }
                status = outcome.failed > 0 ? .failed(outcome.failed) : outcome.waiting > 0 ? .waiting(outcome.waiting) : .done(Date())
            } catch {
                guard isOn else { return }
                status = .failed(papers.count)
            }
        } while again && isOn
    }

    /// iCloud's own news: a file came, or changed.
    private func watch() {
        guard watching.isEmpty else { return }
        query.searchScopes = [NSMetadataQueryUbiquitousDataScope]
        query.predicate = NSPredicate(format: "%K LIKE '*'", NSMetadataItemFSNameKey)
        for name in [Notification.Name.NSMetadataQueryDidFinishGathering, .NSMetadataQueryDidUpdate] {
            watching.append(NotificationCenter.default.addObserver(forName: name, object: query, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.soon(2) }
            })
        }
        // Another iCloud account: another container.
        watching.append(NotificationCenter.default.addObserver(forName: .NSUbiquityIdentityDidChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.engine = nil
                self?.soon(1)
            }
        })
        query.start()
    }
}

/// Settings: the switch and how it stands.
struct SyncSection: View {
    @ObservedObject var sync: LibrarySync

    var body: some View {
        Section {
            Toggle(isOn: Binding(get: { sync.isOn }, set: { sync.turn($0) })) {
                SettingsLabel("用 iCloud 同步文库", symbol: "icloud.fill", color: DuoleafTheme.SettingsPalette.language)
            }
            .tint(DuoleafTheme.switchOn)
            .accessibilityIdentifier("iCloudToggle")
            if sync.isOn {
                HStack(spacing: 8) {
                    line.font(.footnote).foregroundStyle(.secondary)
                    Spacer()
                    if sync.status == .working { ProgressView() } else { Button("立即同步") { sync.soon(0) }.font(.footnote) }
                }
            }
        } header: { Text(verbatim: "iCloud") } footer: {
            Text("同步 PDF、阅读位置、论文信息和译文，存在你自己的 iCloud 里，占用你的储存空间。API 密钥和设置不同步。打开后，在一台设备删除论文，其他设备也会删除；关掉后，这台设备上的论文都还在。")
        }
    }

    @ViewBuilder private var line: some View {
        switch sync.status {
        case .off, .working: Text("正在同步…")
        case .unavailable: Text("用不了 iCloud：请在系统设置里登录 iCloud，并打开 iCloud 云盘。")
        case let .waiting(n): Text("还有 \(n) 个文件正在从 iCloud 下载")
        case let .done(at):
            let time = at.formatted(date: .omitted, time: .shortened)
            Text("已同步 · \(time)")
        case let .failed(n): Text("有 \(n) 篇没能同步，稍后会再试")
        }
    }
}
