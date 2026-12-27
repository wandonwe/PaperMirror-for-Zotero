// TRACE 6.0 (iOS M3b): the translation settings, where the shared core reads them: prefs in
// NativeBridge's UserDefaults dictionary, the API key in the Keychain under the provider's id
// (src/security/credentialStore.ts). The free web engines (Bing, Google) are not offered in the iOS app.
import SwiftUI

struct ProviderOption: Identifiable, Hashable {
    let id: String
    let name: String
    let needsKey: Bool
    let baseURLHint: String
    let group: ProviderGroup
}

/// The sections of the service list.
enum ProviderGroup: CaseIterable {
    case models, regional, other

    var name: LocalizedStringKey {
        switch self {
        case .models: return "常用大模型"
        case .regional: return "国内模型与聚合平台"
        case .other: return "传统翻译与自定义"
        }
    }
}

enum Providers {
    static let all: [ProviderOption] = [
        .init(id: "openai", name: "OpenAI", needsKey: true, baseURLHint: "https://api.openai.com", group: .models),
        .init(id: "anthropic", name: "Anthropic Claude", needsKey: true, baseURLHint: "https://api.anthropic.com", group: .models),
        .init(id: "gemini", name: "Google Gemini", needsKey: true, baseURLHint: "https://generativelanguage.googleapis.com", group: .models),
        .init(id: "deepseek", name: "DeepSeek", needsKey: true, baseURLHint: "https://api.deepseek.com", group: .models),
        .init(id: "qwen", name: String(localized: "通义千问 Qwen"), needsKey: true, baseURLHint: "", group: .regional),
        .init(id: "moonshot", name: "Moonshot Kimi", needsKey: true, baseURLHint: "", group: .regional),
        .init(id: "zhipu", name: String(localized: "智谱 GLM"), needsKey: true, baseURLHint: "", group: .regional),
        .init(id: "openrouter", name: "OpenRouter", needsKey: true, baseURLHint: "", group: .regional),
        .init(id: "siliconflow", name: "SiliconFlow", needsKey: true, baseURLHint: "", group: .regional),
        .init(id: "groq", name: "Groq", needsKey: true, baseURLHint: "", group: .regional),
        .init(id: "deepl", name: "DeepL", needsKey: true, baseURLHint: "", group: .other),
        .init(id: "openai-compatible", name: String(localized: "OpenAI 兼容接口"), needsKey: true, baseURLHint: "https://…", group: .other),
        .init(id: "ollama", name: String(localized: "Ollama（局域网）"), needsKey: false, baseURLHint: "http://192.168.x.x:11434", group: .other)
    ]

    static func option(_ id: String) -> ProviderOption { all.first { $0.id == id } ?? all[0] }
}

/// The prefs and keys the settings page edits, in the stores the core reads.
@MainActor
struct TranslationSettings {
    static let ns = "bilingualReader."
    let defaults: UserDefaults
    let keychain: KeyStore

    init(defaults: UserDefaults = .standard, keychain: KeyStore = Keychain(service: "DuoLeaf.apiKeys")) {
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
    /// 0.2: off unless asked for: references are looked up by their own words, and are up to a third of a review.
    var translateReferences: Bool {
        get { pref("translateReferences") as? Bool ?? false }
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

    /// Services that can join the one chosen: their key is saved, or they need none and have an address.
    func partners(of provider: String) -> [ProviderOption] {
        let keys = providersWithKey()
        return Providers.all.filter { $0.id != provider && ($0.needsKey ? keys.contains($0.id) : !profile($0.id).baseURL.isEmpty) }
    }

    /// The services that share the pages now, the chosen one aside.
    var sharing: [ProviderOption] {
        guard parallelEnabled, provider != "deepl" else { return [] }
        let chosen = Set(parallelProviders)
        return partners(of: provider).filter { chosen.contains($0.id) }
    }

    /// Keeps only services that can share the pages, in the list's order, so the same choice reads the same;
    /// with none of them there is nothing to share.
    func setParallel(_ on: Bool, _ engines: Set<String>) {
        let chosen = partners(of: provider).map(\.id).filter(engines.contains)
        if chosen != parallelProviders { parallelProviders = chosen }
        if (on && !chosen.isEmpty) != parallelEnabled { parallelEnabled = on && !chosen.isEmpty }
    }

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
