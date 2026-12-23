// TRACE 6.0 (iOS M5b): "Test connection" — the plugin's own test
// (validateConfiguration, src/web/probe.ts) run in a reader page that is
// never shown, with the settings as typed. A key typed and not saved yet goes
// to that page in memory only (a script, not the URL), for this one test.
import SwiftUI
import WebKit

@MainActor
final class ConnectionProbe: NSObject, WKScriptMessageHandler {
    struct Result: Equatable {
        let ok: Bool
        let ms: Int
        let detail: String?
    }

    private var view: WKWebView?
    private var bridge: NativeBridge?
    private var done: CheckedContinuation<Result, Never>?

    func run(provider: String, baseURL: String, model: String, typedKey: String) async -> Result {
        cancel()
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.preferredContentMode = .mobile
        config.setURLSchemeHandler(AppSchemeHandler(document: FileManager.default.temporaryDirectory.appendingPathComponent("none.pdf")), forURLScheme: AppSchemeHandler.scheme)
        config.userContentController.add(self, name: "pm")
        let bridge = NativeBridge()
        self.bridge = bridge
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: NativeBridge.name)
        config.userContentController.addUserScript(WKUserScript(source: bridge.bootScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        var probe: [String: Any] = ["providerId": provider, "apiBaseURL": baseURL, "model": model]
        if !typedKey.isEmpty { probe["apiKey"] = typedKey }
        let json = (try? JSONSerialization.data(withJSONObject: probe)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        config.userContentController.addUserScript(WKUserScript(source: "window.__pmProbe = \(json);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 10, height: 10), configuration: config)
        self.view = view
        view.load(URLRequest(url: URL(string: "\(AppSchemeHandler.scheme)://app/reader.html#probe=1")!))
        return await withCheckedContinuation { continuation in
            done = continuation
            Task { [weak self] in
                try? await Task.sleep(nanoseconds: 45_000_000_000)
                self?.finish(Result(ok: false, ms: 45000, detail: "TIMEOUT"))
            }
        }
    }

    func cancel() {
        finish(nil)
    }

    private func finish(_ result: Result?) {
        if let done, let result { done.resume(returning: result) }
        done = nil
        bridge?.cancelAll()
        view?.configuration.userContentController.removeAllScriptMessageHandlers()
        view = nil
        bridge = nil
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], body["type"] as? String == "probe" else { return }
        let ok = body["ok"] as? Bool ?? false
        let ms = body["ms"] as? Int ?? 0
        let status = body["httpStatus"] as? Int
        let detail = ok ? nil : (body["code"] as? String).flatMap { $0 == "UNKNOWN" ? nil : $0 } ?? status.map { "HTTP \($0)" } ?? (body["message"] as? String)
        Task { @MainActor in self.finish(Result(ok: ok, ms: ms, detail: detail)) }
    }
}
