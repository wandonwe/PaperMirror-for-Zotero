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
    let keychain: Keychain

    init(defaults: UserDefaults = .standard, keychain: Keychain = Keychain(service: "PaperMirror.apiKeys")) {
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
    var translateWhileReading: Bool {
        get { pref("autoPrefetch") as? Bool ?? true }
        nonmutating set { setPref("autoPrefetch", newValue) }
    }
    var targetLanguage: String {
        get { pref("targetLanguage") as? String ?? "zh-CN" }
        nonmutating set { setPref("targetLanguage", newValue) }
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
    private func profiles() -> [String: Any] {
        guard let s = pref("providerProfiles") as? String, let data = s.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return obj
    }

    func hasKey(_ id: String) -> Bool { ((try? keychain.all()) ?? []).contains { $0.account == id } }
    func setKey(_ id: String, _ key: String) throws {
        if key.isEmpty { try keychain.remove(account: id) } else { try keychain.set(account: id, secret: key) }
    }
}

struct SettingsView: View {
    private let settings = TranslationSettings()
    @Environment(\.dismiss) private var dismiss
    @State private var provider = "openai"
    @State private var baseURL = ""
    @State private var model = ""
    @State private var key = ""
    @State private var hasKey = false
    @State private var target = "zh-CN"
    @State private var whileReading = true
    @State private var error: String?

    private var option: ProviderOption { Providers.all.first { $0.id == provider } ?? Providers.all[0] }

    var body: some View {
        NavigationStack {
            Form {
                Section("翻译服务") {
                    Picker("服务商", selection: $provider) {
                        ForEach(Providers.all) { Text($0.name).tag($0.id) }
                    }
                    TextField("Base URL（留空用默认）", text: $baseURL, prompt: option.baseURLHint.isEmpty ? Text("默认") : Text(verbatim: option.baseURLHint))
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("模型（留空用默认）", text: $model).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if option.needsKey {
                    Section {
                        SecureField(hasKey ? LocalizedStringKey("已保存（输入新的以替换）") : LocalizedStringKey("API 密钥"), text: $key)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        if hasKey {
                            Button("删除已保存的密钥", role: .destructive) {
                                try? settings.setKey(provider, "")
                                hasKey = false
                            }
                        }
                    } header: { Text("API 密钥") } footer: { Text("密钥只存在本机钥匙串里，只发给你选的服务商。") }
                }
                Section {
                    Toggle("边读边译", isOn: $whileReading)
                } footer: { Text("在一篇论文里点过一次“翻译本页”后，翻到哪页译哪页。译过的页存在本机，不会重复收费。") }
                Section("译文语言") {
                    Picker("目标语言", selection: $target) {
                        Text("简体中文").tag("zh-CN")
                        Text("繁體中文").tag("zh-TW")
                        Text("English").tag("en")
                    }
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存") { save() } }
            }
            .onAppear(perform: load)
            .onChange(of: provider) { _ in loadProvider() }
        }
    }

    private func load() {
        provider = settings.provider
        target = settings.targetLanguage
        whileReading = settings.translateWhileReading
        loadProvider()
    }

    private func loadProvider() {
        let p = settings.profile(provider)
        baseURL = p.baseURL
        model = p.model
        key = ""
        hasKey = settings.hasKey(provider)
    }

    private func save() {
        settings.provider = provider
        settings.targetLanguage = target
        settings.translateWhileReading = whileReading
        settings.setProfile(provider, baseURL: baseURL, model: model)
        do {
            if !key.isEmpty { try settings.setKey(provider, key) }
            dismiss()
        } catch {
            self.error = String(localized: "密钥没能存进钥匙串：\(error.localizedDescription)")
        }
    }
}
