// DuoLeaf (12-26): until 6.0 the app kept its things under its working name. They are taken over once, at the
// first start of a build that knows the new name; this is the only place the old one is still written.
import Foundation

enum FormerName {
    static let old = "PaperMirror", new = "DuoLeaf"

    /// Before anything reads the settings: the app's first step.
    static func takeOver(defaults: UserDefaults = .standard,
                         support: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0],
                         keys: (from: KeyStore, to: KeyStore) = (Keychain(service: "\(old).apiKeys"), Keychain(service: "\(new).apiKeys")),
                         domain: String? = Bundle.main.bundleIdentifier) {
        settings(defaults, domain: domain)
        folder(in: support)
        apiKeys(from: keys.from, to: keys.to)
    }

    /// The library, the settings and the look. What is there under the new name stays.
    static func settings(_ defaults: UserDefaults, domain: String?) {
        let kept = domain.flatMap(defaults.persistentDomain(forName:)) ?? defaults.dictionaryRepresentation()
        for (key, value) in kept where key.hasPrefix("\(old).") {
            let name = new + key.dropFirst(old.count)
            if kept[name] == nil { defaults.set(value, forKey: name) }
            defaults.removeObject(forKey: key)
        }
    }

    /// The translated pages. The folder is moved whole; if the new one is there already, only what it lacks.
    static func folder(in support: URL) {
        let files = FileManager.default
        let from = support.appendingPathComponent(old, isDirectory: true), to = support.appendingPathComponent(new, isDirectory: true)
        guard files.fileExists(atPath: from.path) else { return }
        if !files.fileExists(atPath: to.path), (try? files.moveItem(at: from, to: to)) != nil { return }
        merge(from, into: to)
        // Whatever could not be moved stays for the next start.
        if (try? files.contentsOfDirectory(atPath: from.path))?.isEmpty == true { try? files.removeItem(at: from) }
    }

    private static func merge(_ from: URL, into to: URL) {
        let files = FileManager.default
        for name in (try? files.contentsOfDirectory(atPath: from.path)) ?? [] {
            let a = from.appendingPathComponent(name), b = to.appendingPathComponent(name)
            var isFolder: ObjCBool = false
            if !files.fileExists(atPath: b.path, isDirectory: &isFolder) {
                try? files.moveItem(at: a, to: b)
            } else if isFolder.boolValue {
                merge(a, into: b)
                if (try? files.contentsOfDirectory(atPath: a.path))?.isEmpty == true { try? files.removeItem(at: a) }
            } else {
                try? files.removeItem(at: a)
            }
        }
    }

    /// The API keys. A key is let go under the old name only when it is kept under the new one.
    static func apiKeys(from: KeyStore, to: KeyStore) {
        guard let keys = try? from.all(), !keys.isEmpty, let there = try? to.all() else { return }
        for key in keys {
            if !there.contains(where: { $0.account == key.account }) {
                guard (try? to.set(account: key.account, secret: key.secret)) != nil else { continue }
            }
            try? from.remove(account: key.account)
        }
    }
}
