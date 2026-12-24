// TRACE 6.0 (iOS M3a): what the shared core needs from the app, answered to
// the reader page (src/web/iosPlatform.ts) through one message handler with
// replies: prefs (UserDefaults), secrets (Keychain), http (URLSession), files
// (the app's own data and temp folders only), clipboard, log.
import Foundation
import Security
import UIKit
import WebKit

enum BridgeError: Error, CustomStringConvertible {
    case bad(String)
    var description: String { if case let .bad(m) = self { return m }; return "error" }
}

@MainActor
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "pmNative"
    static let prefsKey = "PaperMirror.prefs"

    let defaults: UserDefaults
    let keychainService: String
    let dataDir: URL
    let tempDir: URL
    let session: URLSession
    var onOpenSettings: (() -> Void)?
    private var requests: [Int: Task<[String: Any], Error>] = [:]

    init(defaults: UserDefaults = .standard,
         keychainService: String = "PaperMirror.apiKeys",
         dataDir: URL = NativeBridge.defaultDataDir(),
         tempDir: URL = FileManager.default.temporaryDirectory.appendingPathComponent("PaperMirror", isDirectory: true),
         session: URLSession = URLSession(configuration: .ephemeral)) {
        self.defaults = defaults
        self.keychainService = keychainService
        self.dataDir = dataDir.standardizedFileURL
        self.tempDir = tempDir.standardizedFileURL
        self.session = session
        try? FileManager.default.createDirectory(at: self.dataDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: self.tempDir, withIntermediateDirectories: true)
    }

    nonisolated static func defaultDataDir() -> URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("PaperMirror", isDirectory: true)
    }

    // MARK: boot

    var prefs: [String: Any] {
        get { defaults.dictionary(forKey: Self.prefsKey) ?? [:] }
        set { defaults.set(newValue, forKey: Self.prefsKey) }
    }

    /// Runs before the page's scripts: the prefs and folders the page reads synchronously.
    func bootScript() -> String {
        let boot: [String: Any] = ["prefs": prefs, "dataDir": dataDir.path, "tempDir": tempDir.path, "locale": Bundle.main.preferredLocalizations.first ?? "zh-Hans"]
        let data = (try? JSONSerialization.data(withJSONObject: boot)) ?? Data("{}".utf8)
        return "window.__pmBoot = \(String(decoding: data, as: UTF8.self));"
    }

    // MARK: messages

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(["ok": false, "error": "bad message"], nil)
            return
        }
        Task { @MainActor in
            do {
                let value = try await self.handle(op, body)
                replyHandler(["ok": true, "value": value ?? NSNull()], nil)
            } catch {
                replyHandler(["ok": false, "error": String(describing: error)], nil)
            }
        }
    }

    func handle(_ op: String, _ a: [String: Any]) async throws -> Any? {
        switch op {
        case "prefs.set":
            guard let key = a["key"] as? String else { throw BridgeError.bad("prefs.set: key") }
            var p = prefs
            p[key] = a["value"] is NSNull ? nil : a["value"]
            prefs = p
            return nil
        case "prefs.clear":
            guard let key = a["key"] as? String else { throw BridgeError.bad("prefs.clear: key") }
            var p = prefs
            p.removeValue(forKey: key)
            prefs = p
            return nil
        case "prefs.get":
            guard let key = a["key"] as? String else { throw BridgeError.bad("prefs.get: key") }
            return prefs[key]
        case "secrets.search": return try Keychain(service: keychainService).all().map { ["username": $0.account, "password": $0.secret] }
        case "secrets.add":
            guard let u = a["username"] as? String, let p = a["password"] as? String else { throw BridgeError.bad("secrets.add") }
            try Keychain(service: keychainService).set(account: u, secret: p)
            return nil
        case "secrets.modify":
            guard let old = a["old"] as? String, let u = a["username"] as? String, let p = a["password"] as? String else { throw BridgeError.bad("secrets.modify") }
            let k = Keychain(service: keychainService)
            if old != u { try k.remove(account: old) }
            try k.set(account: u, secret: p)
            return nil
        case "secrets.remove":
            guard let u = a["username"] as? String else { throw BridgeError.bad("secrets.remove") }
            try Keychain(service: keychainService).remove(account: u)
            return nil
        case "http.request": return try await request(a)
        case "http.cancel":
            if let id = a["id"] as? Int { requests[id]?.cancel() }
            return nil
        case "fs.exists": return FileManager.default.fileExists(atPath: try path(a).path)
        case "fs.read": return try Data(contentsOf: try path(a)).base64EncodedString()
        case "fs.readText": return try String(contentsOf: try path(a), encoding: .utf8)
        case "fs.write":
            guard let b64 = a["base64"] as? String, let data = Data(base64Encoded: b64) else { throw BridgeError.bad("fs.write: data") }
            return try write(data, to: try path(a), mode: a["mode"] as? String ?? "overwrite")
        case "fs.writeText":
            guard let text = a["text"] as? String else { throw BridgeError.bad("fs.writeText: text") }
            return try write(Data(text.utf8), to: try path(a), mode: "overwrite")
        case "fs.remove":
            let url = try path(a)
            if !FileManager.default.fileExists(atPath: url.path) {
                if a["ignoreAbsent"] as? Bool ?? true { return nil }
                throw BridgeError.bad("fs.remove: absent")
            }
            try FileManager.default.removeItem(at: url)
            return nil
        case "fs.mkdir":
            try FileManager.default.createDirectory(at: try path(a), withIntermediateDirectories: true)
            return nil
        case "fs.children":
            let url = try path(a)
            return try FileManager.default.contentsOfDirectory(atPath: url.path).map { url.appendingPathComponent($0).path }
        case "fs.stat":
            let url = try path(a)
            guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path) else { return nil }
            let type = (attrs[.type] as? FileAttributeType) == .typeDirectory ? "directory" : "regular"
            let modified = (attrs[.modificationDate] as? Date).map { $0.timeIntervalSince1970 * 1000 } ?? 0
            return ["size": (attrs[.size] as? NSNumber)?.intValue ?? 0, "lastModified": modified, "type": type]
        case "ui.copy":
            UIPasteboard.general.string = a["text"] as? String ?? ""
            return nil
        case "ui.openSettings":
            onOpenSettings?()
            return nil
        case "log":
            #if DEBUG
            print("[PaperMirror] \(a["level"] as? String ?? "debug"): \(a["line"] as? String ?? "")")
            #endif
            return nil
        default:
            throw BridgeError.bad("unknown op \(op)")
        }
    }

    // MARK: files

    /// The file a page path names, inside the app's data or temp folder only.
    func path(_ a: [String: Any]) throws -> URL {
        guard let raw = a["path"] as? String, raw.hasPrefix("/") else { throw BridgeError.bad("path must be absolute") }
        let url = URL(fileURLWithPath: raw).standardizedFileURL
        for root in [dataDir, tempDir] where url.path == root.path || url.path.hasPrefix(root.path + "/") { return url }
        throw BridgeError.bad("path outside the app's folders")
    }

    private func write(_ data: Data, to url: URL, mode: String) throws -> Int {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        switch mode {
        case "create":
            if FileManager.default.fileExists(atPath: url.path) { throw BridgeError.bad("fs.write: exists") }
            try data.write(to: url, options: .atomic)
        case "append":
            if let handle = try? FileHandle(forWritingTo: url) {
                defer { try? handle.close() }
                try handle.seekToEnd()
                try handle.write(contentsOf: data)
            } else {
                try data.write(to: url, options: .atomic)
            }
        default:
            try data.write(to: url, options: .atomic)
        }
        return data.count
    }

    // MARK: http

    /// HTTPS anywhere; plain HTTP only to this device or the local network (a local model server).
    nonisolated static func allowed(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return false }
        if scheme == "https" { return true }
        guard scheme == "http" else { return false }
        if host == "localhost" || host.hasSuffix(".local") || host == "::1" { return true }
        let parts = host.split(separator: ".").compactMap { Int($0) }
        guard parts.count == 4, parts.allSatisfy({ (0...255).contains($0) }) else { return false }
        return parts[0] == 127 || parts[0] == 10 || (parts[0] == 192 && parts[1] == 168) || (parts[0] == 172 && (16...31).contains(parts[1])) || (parts[0] == 169 && parts[1] == 254)
    }

    /// M5a: cancels every request still on its way (the reader closed).
    func cancelAll() {
        for task in requests.values { task.cancel() }
        requests.removeAll()
    }

    private func request(_ a: [String: Any]) async throws -> [String: Any] {
        guard let id = a["id"] as? Int, let urlString = a["url"] as? String, let url = URL(string: urlString) else { throw BridgeError.bad("http.request: url") }
        guard Self.allowed(url) else { throw BridgeError.bad("http.request: only https, or http on the local network") }
        var req = URLRequest(url: url)
        req.httpMethod = (a["method"] as? String) == "POST" ? "POST" : "GET"
        req.timeoutInterval = max(1, (a["timeoutMs"] as? Double ?? 60000) / 1000)
        for (k, v) in a["headers"] as? [String: String] ?? [:] { req.setValue(v, forHTTPHeaderField: k) }
        if let body = a["body"] as? String { req.httpBody = Data(body.utf8) }
        let session = self.session
        let task = Task { () throws -> [String: Any] in
            let (data, response) = try await session.data(for: req)
            let http = response as? HTTPURLResponse
            return [
                "status": http?.statusCode ?? 0,
                "text": String(decoding: data, as: UTF8.self),
                "finalURL": http?.url?.absoluteString ?? urlString,
                "retryAfter": http?.value(forHTTPHeaderField: "Retry-After") ?? NSNull()
            ]
        }
        requests[id] = task
        defer { requests[id] = nil }
        do { return try await task.value } catch is CancellationError { throw BridgeError.bad("cancelled") } catch let e as URLError where e.code == .cancelled { throw BridgeError.bad("cancelled") } catch let e as URLError where e.code == .timedOut { throw BridgeError.bad("timed out") }
    }
}

/// Where the API keys are kept: the Keychain; tests bring their own.
protocol KeyStore {
    func set(account: String, secret: String) throws
    func remove(account: String) throws
    func all() throws -> [(account: String, secret: String)]
}

/// API keys as generic passwords of one service, one account per provider.
struct Keychain: KeyStore {
    let service: String

    private func base(_ account: String? = nil) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        if let account { q[kSecAttrAccount as String] = account }
        return q
    }

    func set(account: String, secret: String) throws {
        let data = Data(secret.utf8)
        let status = SecItemUpdate(base(account) as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var add = base(account)
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let s = SecItemAdd(add as CFDictionary, nil)
            guard s == errSecSuccess else { throw BridgeError.bad("keychain add \(s)") }
        } else if status != errSecSuccess {
            throw BridgeError.bad("keychain update \(status)")
        }
    }

    func remove(account: String) throws {
        let s = SecItemDelete(base(account) as CFDictionary)
        guard s == errSecSuccess || s == errSecItemNotFound else { throw BridgeError.bad("keychain delete \(s)") }
    }

    func all() throws -> [(account: String, secret: String)] {
        var q = base()
        q[kSecMatchLimit as String] = kSecMatchLimitAll
        q[kSecReturnAttributes as String] = true
        q[kSecReturnData as String] = true
        var out: CFTypeRef?
        let s = SecItemCopyMatching(q as CFDictionary, &out)
        if s == errSecItemNotFound { return [] }
        guard s == errSecSuccess, let items = out as? [[String: Any]] else { throw BridgeError.bad("keychain search \(s)") }
        return items.compactMap { item in
            guard let account = item[kSecAttrAccount as String] as? String, let data = item[kSecValueData as String] as? Data else { return nil }
            return (account, String(decoding: data, as: UTF8.self))
        }
    }
}
