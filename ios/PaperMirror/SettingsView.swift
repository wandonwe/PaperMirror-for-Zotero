// TRACE 6.0 (iOS M3b): translation settings. Written where the shared core
// reads them: prefs in NativeBridge's UserDefaults dictionary, the API key in
// the Keychain under the provider's id (src/security/credentialStore.ts).
// The free web engines (Bing, Google) are not offered in the iOS app.
import SwiftUI

struct ProviderOption: Identifiable, Hashable {
    let id: String
    let name: String
    let needsKey: Bool
    let baseURLHint: String
}

enum Providers {
    static let all: [ProviderOption] = [
        .init(id: "openai", name: "OpenAI", needsKey: true, baseURLHint: "https://api.openai.com"),
        .init(id: "anthropic", name: "Anthropic Claude", needsKey: true, baseURLHint: "https://api.anthropic.com"),
        .init(id: "gemini", name: "Google Gemini", needsKey: true, baseURLHint: "https://generativelanguage.googleapis.com"),
        .init(id: "deepseek", name: "DeepSeek", needsKey: true, baseURLHint: "https://api.deepseek.com"),
        .init(id: "qwen", name: String(localized: "通义千问 Qwen"), needsKey: true, baseURLHint: ""),
        .init(id: "moonshot", name: "Moonshot Kimi", needsKey: true, baseURLHint: ""),
        .init(id: "zhipu", name: String(localized: "智谱 GLM"), needsKey: true, baseURLHint: ""),
        .init(id: "openrouter", name: "OpenRouter", needsKey: true, baseURLHint: ""),
        .init(id: "siliconflow", name: "SiliconFlow", needsKey: true, baseURLHint: ""),
        .init(id: "groq", name: "Groq", needsKey: true, baseURLHint: ""),
        .init(id: "deepl", name: "DeepL", needsKey: true, baseURLHint: ""),
        .init(id: "openai-compatible", name: String(localized: "OpenAI 兼容接口"), needsKey: true, baseURLHint: "https://…"),
        .init(id: "ollama", name: String(localized: "Ollama（局域网）"), needsKey: false, baseURLHint: "http://192.168.x.x:11434")
    ]
}

/// The prefs and keys the settings page edits, in the stores the core reads.
@MainActor
struct TranslationSettings {
    static let ns = "bilingualReader."
    let defaults: UserDefaults
    let keychain: KeyStore

    init(defaults: UserDefaults = .standard, keychain: KeyStore = Keychain(service: "PaperMirror.apiKeys")) {
        self.defaults = defaults
        self.keychain = keychain
    }

    private var prefs: [String: Any] {
        get { defaults.dictionary(forKey: NativeBridge.prefsKey) ?? [:] }
        nonmutating set { defaults.set(newValue, forKey: NativeBridge.prefsKey) }
    }

    func pref(_ key: String) -> Any? { prefs[Self.ns + key] }
    func setPref(_ key: String, _ value: Any?) {
        var p = prefs
        p[Self.ns + key] = value
        prefs = p
    }

    var provider: String {
        get { pref("provider") as? String ?? "openai" }
        nonmutating set { setPref("provider", newValue) }
    }
    /// The plugin's autoPrefetch: after the first Translate in a paper, pages are translated as they come into view.
    /// M5b: the plugin's translateReferences (the references section is translated too); read when a paper opens.
    var translateReferences: Bool {
        get { pref("translateReferences") as? Bool ?? true }
        nonmutating set { setPref("translateReferences", newValue) }
    }
    var translateWhileReading: Bool {
        get { pref("autoPrefetch") as? Bool ?? true }
        nonmutating set { setPref("autoPrefetch", newValue) }
    }
    var targetLanguage: String {
        get { pref("targetLanguage") as? String ?? "zh-CN" }
        nonmutating set { setPref("targetLanguage", newValue) }
    }

    /// iOS polish: several services at once (the plugin's parallelProviders); the choice is kept when switched off.
    var parallelEnabled: Bool {
        get { pref("parallelEnabled") as? Bool ?? false }
        nonmutating set { setPref("parallelEnabled", newValue) }
    }
    var parallelProviders: [String] {
        get {
            guard let s = pref("parallelProviders") as? String, let list = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String] else { return [] }
            return list
        }
        nonmutating set {
            guard let data = try? JSONSerialization.data(withJSONObject: newValue) else { return }
            setPref("parallelProviders", String(decoding: data, as: UTF8.self))
        }
    }
    /// The services with a saved key.
    func providersWithKey() -> Set<String> { Set(((try? keychain.all()) ?? []).map(\.account)) }

    /// One provider's Base URL / model, kept in the JSON the core parses (providerProfiles, apiBaseUrl / model).
    func profile(_ id: String) -> (baseURL: String, model: String) {
        let all = profiles()
        let p = all[id] as? [String: Any] ?? [:]
        return (p["apiBaseUrl"] as? String ?? "", p["model"] as? String ?? "")
    }
    func setProfile(_ id: String, baseURL: String, model: String) {
        var all = profiles()
        var p = all[id] as? [String: Any] ?? [:]
        p["apiBaseUrl"] = baseURL.trimmingCharacters(in: .whitespaces).isEmpty ? nil : baseURL.trimmingCharacters(in: .whitespaces)
        p["model"] = model.trimmingCharacters(in: .whitespaces).isEmpty ? nil : model.trimmingCharacters(in: .whitespaces)
        all[id] = p
        if let data = try? JSONSerialization.data(withJSONObject: all), let s = String(data: data, encoding: .utf8) { setPref("providerProfiles", s) }
    }
    /// M5a: the profiles' contents (order and empty entries aside), to tell whether they changed.
    var profilesNormalized: [String: [String: String]] {
        var out: [String: [String: String]] = [:]
        for (id, value) in profiles() {
            let fields = (value as? [String: Any] ?? [:]).compactMapValues { $0 as? String }.filter { !$0.value.isEmpty }
            if !fields.isEmpty { out[id] = fields }
        }
        return out
    }
    private func profiles() -> [String: Any] {
        guard let s = pref("providerProfiles") as? String, let data = s.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return obj
    }

    func hasKey(_ id: String) -> Bool { ((try? keychain.all()) ?? []).contains { $0.account == id } }
    func setKey(_ id: String, _ key: String) throws {
        if key.isEmpty { try keychain.remove(account: id) } else { try keychain.set(account: id, secret: key) }
    }

    /// iOS audit: everything edited in one visit, saved together: the keys first (they alone can fail), and as they
    /// were again if one fails; then the rest. Returns whether a key changed.
    func commitKeys(_ typed: [String: String], removing: Set<String>) throws -> Bool {
        let typed = typed.filter { !$0.value.isEmpty }
        let removing = removing.subtracting(typed.keys)
        guard !typed.isEmpty || !removing.isEmpty else { return false }
        let before = Dictionary(try keychain.all().map { ($0.account, $0.secret) }, uniquingKeysWith: { a, _ in a })
        var touched: [String] = []
        do {
            for (id, key) in typed { touched.append(id); try setKey(id, key) }
            for id in removing { touched.append(id); try setKey(id, "") }
        } catch {
            for id in touched { try? setKey(id, before[id] ?? "") }
            throw error
        }
        return true
    }
}

/// M5a: what a reader page reads from the settings when it loads; a reader reloads only when it changed.
struct SettingsSnapshot: Equatable {
    let provider: String
    let target: String
    let whileReading: Bool
    let references: Bool
    let profiles: [String: [String: String]]
    let parallel: [String]

    @MainActor init(_ settings: TranslationSettings) {
        provider = settings.provider
        target = settings.targetLanguage
        whileReading = settings.translateWhileReading
        references = settings.translateReferences
        profiles = settings.profilesNormalized
        parallel = settings.parallelEnabled ? settings.parallelProviders : []
    }
}

/// M5a: what was typed for a provider and not saved yet — kept while another provider is looked at.
struct ProviderDraft: Equatable {
    var baseURL: String
    var model: String
    var key: String
}

struct SettingsView: View {
    private let settings: TranslationSettings
    /// M5a: called after Save with whether anything a reader page reads changed (Cancel calls nothing).
    private let onSaved: ((Bool) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var provider = "openai"
    /// M5a: the provider whose fields are shown, and the other providers' unsaved fields.
    @State private var shownProvider = ""
    @State private var drafts: [String: ProviderDraft] = [:]
    @State private var before: SettingsSnapshot?
    @State private var keyChanged = false

    @MainActor init(settings: TranslationSettings? = nil, onSaved: ((Bool) -> Void)? = nil) {
        self.settings = settings ?? TranslationSettings()
        self.onSaved = onSaved
    }
    @State private var baseURL = ""
    @State private var model = ""
    @State private var key = ""
    @State private var hasKey = false
    @State private var target = "zh-CN"
    @State private var whileReading = true
    @State private var references = true
    /// iOS polish: several services at once, and which.
    @State private var parallel = false
    @State private var engines: Set<String> = []
    @State private var withKey: Set<String> = []
    /// iOS audit: saved keys to be deleted when these settings are saved.
    @State private var removing: Set<String> = []
    @State private var showAddress = false
    /// M5b: "Test connection".
    @StateObject private var tester = ConnectionTester()
    @EnvironmentObject private var sync: LibrarySync
    @State private var error: String?

    /// Services that can join the one chosen: their key is saved (or just typed), or they need none and have an address.
    private var partners: [ProviderOption] {
        Providers.all.filter { o in
            guard o.id != provider else { return false }
            if o.needsKey { return withKey.contains(o.id) || !(drafts[o.id]?.key.isEmpty ?? true) }
            return !(drafts[o.id]?.baseURL ?? settings.profile(o.id).baseURL).isEmpty
        }
    }

    private var option: ProviderOption { Providers.all.first { $0.id == provider } ?? Providers.all[0] }

    private var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 14) {
                        Image("BrandMark").resizable().frame(width: 56, height: 56).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("霜叶").font(.title3.weight(.semibold))
                            keyStatus
                        }
                    }
                    .padding(.vertical, 4)
                }
                Section {
                    Picker(selection: $provider) {
                        ForEach(Providers.all) { o in Text(verbatim: withKey.contains(o.id) ? "\(o.name) ✓" : o.name).tag(o.id) }
                    } label: { Label { Text("服务商") } icon: { SettingsIcon(symbol: "sparkles", color: DuoleafTheme.SettingsPalette.provider) } }
                    // iOS polish: the model from the catalogue; DeepL has none to choose.
                    if provider != "deepl" {
                        NavigationLink { ModelPicker(provider: provider, model: $model) } label: {
                            LabeledContent {
                                if model.isEmpty {
                                    if let name = ModelCatalog.all[provider]?.default { Text(verbatim: name) } else { Text("默认") }
                                } else { Text(verbatim: model) }
                            } label: { Label { Text("模型") } icon: { SettingsIcon(symbol: "cpu", color: DuoleafTheme.SettingsPalette.model) } }
                                .lineLimit(1)
                        }
                        .accessibilityIdentifier("modelRow")
                    }
                    if option.needsKey {
                        LabeledContent {
                            SecureField(hasKey ? LocalizedStringKey("已保存（输入新的以替换）") : LocalizedStringKey("API 密钥"), text: $key)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                                .multilineTextAlignment(.trailing)
                        } label: { Label { Text("API 密钥") } icon: { SettingsIcon(symbol: "key.fill", color: DuoleafTheme.SettingsPalette.apiKey) } }
                    }
                    // The address matters for a local server or a compatible service; for the others it is out of the way.
                    if showAddress || !baseURL.isEmpty || ["ollama", "openai-compatible"].contains(provider) {
                        LabeledContent {
                            TextField("Base URL（留空用默认）", text: $baseURL, prompt: option.baseURLHint.isEmpty ? Text("默认") : Text(verbatim: option.baseURLHint))
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .multilineTextAlignment(.trailing)
                        } label: { Label { Text("地址") } icon: { SettingsIcon(symbol: "link", color: DuoleafTheme.SettingsPalette.neutral) } }
                    } else {
                        Button("自定义接口地址") { showAddress = true }.font(.subheadline)
                    }
                } header: { Text("翻译服务") } footer: {
                    if option.needsKey { Label("密钥只存在本机钥匙串里，只发给你选的服务商。", systemImage: "lock.fill") }
                }
                // M5b: the plugin's own connection test, with the fields as typed.
                Section {
                    Button { Task { await tester.run(provider: provider, baseURL: baseURL, model: model, typedKey: key) } } label: {
                        HStack {
                            Label { Text("测试连接") } icon: { SettingsIcon(symbol: "bolt.horizontal.fill", color: DuoleafTheme.SettingsPalette.connection) }
                            Spacer()
                            switch tester.state {
                            case .idle: EmptyView()
                            case .running: ProgressView()
                            case let .finished(result):
                                if result.ok {
                                    Label { Text(verbatim: "\(result.ms) ms") } icon: { Image(systemName: "checkmark.circle.fill").foregroundStyle(.green) }
                                        .font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                                } else {
                                    Label { Text(verbatim: result.detail ?? "") } icon: { Image(systemName: "xmark.octagon.fill").foregroundStyle(.red) }
                                        .font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                                }
                            }
                        }
                    }
                    .disabled(tester.state == .running || (option.needsKey && !hasKey && key.isEmpty))
                    .accessibilityIdentifier("testConnection")
                }
                if option.needsKey, hasKey {
                    Section {
                        Button("删除已保存的密钥", role: .destructive) {
                            removing.insert(provider)
                            hasKey = false
                            withKey.remove(provider)
                        }
                    }
                } else if removing.contains(provider), key.isEmpty {
                    Section {
                        Button("恢复密钥") {
                            removing.remove(provider)
                            hasKey = true
                            withKey.insert(provider)
                        }
                    } footer: { Text("点“保存”后才会删除；点“取消”则保留。") }
                }
                parallelSection
                if LibrarySync.offered { SyncSection(sync: sync) }
                Section {
                    Toggle(isOn: $whileReading) { Label { Text("边读边译") } icon: { SettingsIcon(symbol: "book.fill", color: DuoleafTheme.SettingsPalette.reading) } }
                    Toggle(isOn: $references) { Label { Text("翻译参考文献") } icon: { SettingsIcon(symbol: "text.book.closed.fill", color: DuoleafTheme.SettingsPalette.references) } }
                    Picker(selection: $target) {
                        Text("简体中文").tag("zh-CN")
                        Text("繁體中文").tag("zh-TW")
                        Text("English").tag("en")
                    } label: { Label { Text("译文语言") } icon: { SettingsIcon(symbol: "globe", color: DuoleafTheme.SettingsPalette.language) } }
                } header: { Text("阅读") } footer: { Text("在一篇论文里点过一次“翻译本页”后，翻到哪页译哪页。译过的页存在本机，再看时不用重译；换服务商、模型或译文语言后要重新翻译。") }
                Section {
                    LabeledContent { Text(verbatim: version) } label: { Label { Text("版本") } icon: { SettingsIcon(symbol: "info", color: DuoleafTheme.SettingsPalette.neutral) } }
                    Label {
                        if sync.isOn { Text("PDF 和译文存在这台设备和你自己的 iCloud 里，开发者不收集任何数据。翻译或解释时，相关文字会发给你选的服务：\(receivers)。") }
                        else { Text("PDF 和译文存在这台设备上，开发者不收集任何数据。翻译或解释时，相关文字会发给你选的服务：\(receivers)。") }
                    } icon: { SettingsIcon(symbol: "hand.raised.fill", color: DuoleafTheme.SettingsPalette.privacy) }
                        .font(.subheadline)
                } header: { Text("关于") }
                if let error { Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存") { save() }.fontWeight(.semibold) }
            }
            .onAppear(perform: load)
            .onDisappear { tester.cancel() }
            // iOS audit: a result is about the fields it was asked with.
            .onChange(of: [provider, baseURL, model, key, hasKey ? "key" : ""]) { _ in tester.cancel() }
            .onChange(of: provider) { next in
                // M5a: switching providers keeps what was typed for the one left.
                if !shownProvider.isEmpty, shownProvider != next { drafts[shownProvider] = ProviderDraft(baseURL: baseURL, model: model, key: key) }
                loadProvider()
            }
        }
    }

    /// iOS polish: pages shared out among several services, as in the plugin.
    private var parallelSection: some View {
        Section {
            Toggle(isOn: $parallel) { Label { Text("多引擎并行") } icon: { SettingsIcon(symbol: "arrow.triangle.branch", color: DuoleafTheme.SettingsPalette.connection) } }
                .disabled(partners.isEmpty || provider == "deepl")
                .accessibilityIdentifier("parallelToggle")
            if parallel, provider != "deepl" {
                ForEach(partners) { o in
                    Toggle(isOn: Binding(get: { engines.contains(o.id) }, set: { on in if on { engines.insert(o.id) } else { engines.remove(o.id) } })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: o.name)
                            let own = drafts[o.id]?.model ?? settings.profile(o.id).model
                            Text(verbatim: own.isEmpty ? (ModelCatalog.all[o.id]?.default ?? "") : own).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        } footer: {
            if partners.isEmpty {
                Text("先为另一家服务商保存密钥，就能让几家同时翻译。")
            } else {
                Text("每页只交给一家翻译，不会重复收费；正在读的页交给最快的一家。各家译法略有不同，讲究前后一致时建议只用一家。")
            }
        }
    }

    /// iOS audit: who receives the text, as chosen now.
    private var receivers: String {
        let others = parallel && provider != "deepl" ? partners.filter { engines.contains($0.id) }.map(\.name) : []
        return ([option.name] + others).formatted(.list(type: .and))
    }

    /// Whether translating can start: the service and whether its key is saved.
    @ViewBuilder private var keyStatus: some View {
        if !option.needsKey {
            Label { Text("\(option.name) · 不需要密钥") } icon: { Image(systemName: "checkmark.circle.fill").foregroundStyle(.green) }
                .font(.subheadline).foregroundStyle(.secondary)
        } else if !key.isEmpty {
            Label { Text("\(option.name) · 新密钥待保存") } icon: { Image(systemName: "circle.dashed").foregroundStyle(.orange) }
                .font(.subheadline).foregroundStyle(.secondary)
        } else if hasKey {
            Label { Text("\(option.name) · 密钥已保存") } icon: { Image(systemName: "checkmark.circle.fill").foregroundStyle(.green) }
                .font(.subheadline).foregroundStyle(.secondary)
        } else {
            Label { Text("\(option.name) · 还没有密钥") } icon: { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange) }
                .font(.subheadline).foregroundStyle(.secondary)
        }
    }

    private func load() {
        // Back from the model list: what was typed stays.
        guard shownProvider.isEmpty else { return }
        parallel = settings.parallelEnabled
        engines = Set(settings.parallelProviders)
        withKey = settings.providersWithKey()
        before = SettingsSnapshot(settings)
        provider = settings.provider
        target = settings.targetLanguage
        whileReading = settings.translateWhileReading
        references = settings.translateReferences
        loadProvider()
    }

    private func loadProvider() {
        shownProvider = provider
        showAddress = false
        hasKey = settings.hasKey(provider) && !removing.contains(provider)
        if let draft = drafts[provider] {
            baseURL = draft.baseURL
            model = draft.model
            key = draft.key
            return
        }
        let p = settings.profile(provider)
        baseURL = p.baseURL
        model = p.model
        key = ""
    }

    private func save() {
        drafts[provider] = ProviderDraft(baseURL: baseURL, model: model, key: key)
        do {
            // First what can fail; nothing else is saved then, and what was typed stays on the page.
            keyChanged = try settings.commitKeys(drafts.mapValues { $0.key.trimmingCharacters(in: .whitespacesAndNewlines) }, removing: removing)
        } catch {
            self.error = String(localized: "没有保存：钥匙串不可用（\(error.localizedDescription)）")
            return
        }
        settings.provider = provider
        settings.targetLanguage = target
        settings.translateWhileReading = whileReading
        settings.translateReferences = references
        // Only services the reader can see chosen; in the list's order, so the same choice reads the same.
        let chosen = Providers.all.map(\.id).filter { id in engines.contains(id) && partners.contains { $0.id == id } }
        if chosen != settings.parallelProviders { settings.parallelProviders = chosen }
        if (parallel && !chosen.isEmpty) != settings.parallelEnabled { settings.parallelEnabled = parallel && !chosen.isEmpty }
        // Every provider edited in this visit, not only the one shown.
        for (id, draft) in drafts { settings.setProfile(id, baseURL: draft.baseURL, model: draft.model) }
        let changed = before != SettingsSnapshot(settings) || keyChanged
        dismiss()
        onSaved?(changed)
    }
}

/// M5b: the state of "Test connection".
@MainActor
final class ConnectionTester: ObservableObject {
    enum State: Equatable { case idle, running, finished(ConnectionProbe.Result) }
    @Published var state: State = .idle
    private let probe = ConnectionProbe()

    func run(provider: String, baseURL: String, model: String, typedKey: String) async {
        state = .running
        guard let result = await probe.run(provider: provider, baseURL: baseURL, model: model, typedKey: typedKey) else { return }
        state = .finished(result)
    }

    func cancel() {
        probe.cancel()
        state = .idle
    }
}
