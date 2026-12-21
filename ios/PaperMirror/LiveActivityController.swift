// TRACE 6.0 (iOS M5d): the app's side of the Live Activity — started when the
// reader begins translating the whole paper, updated once per page, ended
// when it finishes or stops (kept a while on the Lock Screen). Paused when the
// app is put away long enough for its page to stop; on again when it is back.
import ActivityKit
import Foundation
import UIKit

@MainActor
final class LiveActivityController {
    static let shared = LiveActivityController()
    /// CI: started, updates, ended.
    private(set) var log: [String: Any] = [:]
    private var last: [String: Int] = [:]
    private var activity: Any?
    private var background: UIBackgroundTaskIdentifier = .invalid
    private var current: (title: String, file: String, state: [String: Any])?

    /// A "whole" message from the reader page: start, update (only when a page settled), or end.
    func follow(_ message: [String: Any], title: String, file: String) {
        guard #available(iOS 16.2, *) else { return }
        let state = PaperMirrorActivityAttributes.ContentState(
            done: message["done"] as? Int ?? 0, total: message["total"] as? Int ?? 0, failed: message["failed"] as? Int ?? 0,
            page: message["page"] as? Int ?? 0, running: message["running"] as? Bool ?? false, paused: false)
        current = (title, file, message)
        let key = ["done": state.done, "failed": state.failed, "running": state.running ? 1 : 0]
        if key == last, activity != nil { return } // once per page, not per request
        last = key
        if activity == nil {
            guard state.running, ActivityAuthorizationInfo().areActivitiesEnabled else {
                log["enabled"] = ActivityAuthorizationInfo().areActivitiesEnabled
                return
            }
            do {
                activity = try Activity.request(attributes: PaperMirrorActivityAttributes(title: title, file: file), content: ActivityContent(state: state, staleDate: nil))
                log["started"] = true
            } catch {
                log["error"] = String(describing: error)
            }
            return
        }
        guard let activity = activity as? Activity<PaperMirrorActivityAttributes> else { return }
        log["updates"] = (log["updates"] as? Int ?? 0) + 1
        if state.running {
            Task { await activity.update(ActivityContent(state: state, staleDate: nil)) }
        } else {
            // Finished or stopped: shown a while longer, then gone.
            Task { await activity.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(15 * 60))) }
            self.activity = nil
            last = [:]
            log["ended"] = true
        }
    }

    /// The app goes to the background: the page under way may finish (about 30 s); after that the activity says "paused".
    func didEnterBackground() {
        guard #available(iOS 16.2, *), let activity = activity as? Activity<PaperMirrorActivityAttributes> else { return }
        background = UIApplication.shared.beginBackgroundTask(withName: "PaperMirror.whole") { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                var s = activity.content.state
                s.paused = true
                await activity.update(ActivityContent(state: s, staleDate: nil))
                UIApplication.shared.endBackgroundTask(self.background)
                self.background = .invalid
            }
        }
    }

    /// Back in the foreground: the translation goes on; so does the activity.
    func didBecomeActive() {
        if background != .invalid {
            UIApplication.shared.endBackgroundTask(background)
            background = .invalid
        }
        guard #available(iOS 16.2, *), let activity = activity as? Activity<PaperMirrorActivityAttributes>, activity.content.state.paused else { return }
        var s = activity.content.state
        s.paused = false
        Task { await activity.update(ActivityContent(state: s, staleDate: nil)) }
    }
}
