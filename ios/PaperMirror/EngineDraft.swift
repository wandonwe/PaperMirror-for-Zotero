// iOS settings (2026-12-25): what is typed on the translation engine page and not saved yet.
import Foundation

/// M5a: what was typed for one service — kept while another service is looked at.
struct ProviderDraft: Equatable {
    var baseURL = ""
    var model = ""
    var key = ""
}

struct EngineDraft: Equatable {
    var provider = "openai"
    private(set) var fields: [String: ProviderDraft] = [:]
    /// Services whose key is saved; and those of them whose key goes when the page is saved.
    private(set) var saved: Set<String> = []
    private(set) var removing: Set<String> = []

    init() {}

    @MainActor init(_ settings: TranslationSettings) {
        provider = settings.provider
        saved = settings.providersWithKey()
        for o in Providers.all {
            let p = settings.profile(o.id)
            fields[o.id] = ProviderDraft(baseURL: p.baseURL, model: p.model)
        }
    }

    var option: ProviderOption { Providers.option(provider) }

    /// The fields of the service chosen.
    var current: ProviderDraft {
        get { fields[provider] ?? ProviderDraft() }
        set { fields[provider] = newValue }
    }

    var hasKey: Bool { hasKey(provider) }
    func hasKey(_ id: String) -> Bool { saved.contains(id) && !removing.contains(id) }

    /// Ready to translate: a key saved or typed, or for a local service an address.
    func isConfigured(_ o: ProviderOption) -> Bool {
        let f = fields[o.id] ?? ProviderDraft()
        return o.needsKey ? hasKey(o.id) || !f.key.isEmpty : !f.baseURL.trimmingCharacters(in: .whitespaces).isEmpty
    }

    var canTest: Bool { !option.needsKey || hasKey || !current.key.isEmpty }
    /// The key of the service shown is marked to go, and no new one is typed.
    var isRemovingKey: Bool { removing.contains(provider) && current.key.isEmpty }

    mutating func removeKey() { if saved.contains(provider) { removing.insert(provider) } }
    mutating func restoreKey() { removing.remove(provider) }

    /// Saves every service edited, not only the one shown. The keys first: they alone can fail, and nothing else
    /// is saved then. Returns whether a key changed.
    @MainActor func save(to settings: TranslationSettings, from before: EngineDraft) throws -> Bool {
        let keys = fields.mapValues { $0.key.trimmingCharacters(in: .whitespacesAndNewlines) }
        let changed = try settings.commitKeys(keys, removing: removing)
        settings.provider = provider
        for (id, f) in fields where f.baseURL != before.fields[id]?.baseURL || f.model != before.fields[id]?.model {
            settings.setProfile(id, baseURL: f.baseURL, model: f.model)
        }
        // The service chosen, or one without its key, no longer shares the pages.
        settings.setParallel(settings.parallelEnabled, Set(settings.parallelProviders))
        return changed
    }
}
