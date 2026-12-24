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
    private var pausing: Task<Void, Never>?
    /// In the background with only seconds left: a page settling now does not say "running" again.
    private var outOfTime = false
    private var current: (title: String, file: String, state: [String: Any])?
    /// M5f: the activity follows one page (its number), not the whole paper.
    private var single: Int?
    private var lastPage: AnyHashable?

    /// A "whole" message from the reader page: start, update (only when a page settled), or end.
    func follow(_ message: [String: Any], title: String, file: String) {
        guard #available(iOS 16.2, *) else { return }
        let state = PaperMirrorActivityAttributes.ContentState(
            done: message["done"] as? Int ?? 0, total: message["total"] as? Int ?? 0, failed: message["failed"] as? Int ?? 0,
            page: message["page"] as? Int ?? 0, running: message["running"] as? Bool ?? false, paused: outOfTime)
        current = (title, file, message)
        if single != nil { endPage() } // the whole paper takes over from the page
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

    /// M5f: the page in view while it is translated. Started in the foreground (where the island stays
    /// hidden: the reader shows the state under the title); seen when the reader leaves the app. A page
    /// finished in the foreground ends at once; one finished while away stays (green, or amber with what
    /// was kept) until the reader is back.
    func followPage(_ state: Any?, title: String, file: String) {
        guard #available(iOS 16.2, *), activity == nil || single != nil else { return }
        guard let state = state as? PaperMirrorActivityAttributes.ContentState else { return }
        if let page = single, page != state.page { endPage() }
        if activity == nil {
            guard state.running, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
            do {
                activity = try Activity.request(attributes: PaperMirrorActivityAttributes(title: title, file: file), content: ActivityContent(state: state, staleDate: nil))
                single = state.page
                lastPage = state
                log["pageStarted"] = (log["pageStarted"] as? Int ?? 0) + 1
            } catch {
                log["error"] = String(describing: error)
            }
            return
        }
        guard let activity = activity as? Activity<PaperMirrorActivityAttributes>, lastPage != AnyHashable(state) else { return }
        lastPage = state
        if !state.running, UIApplication.shared.applicationState == .active {
            endPage()
            return
        }
        Task { await activity.update(ActivityContent(state: state, staleDate: nil)) }
    }

    /// M5f: the page's activity goes (another page, the whole paper, or the reader is back).
    func endPage() {
        guard #available(iOS 16.2, *), single != nil else { return }
        if let activity = activity as? Activity<PaperMirrorActivityAttributes> {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
        activity = nil
        single = nil
        lastPage = nil
        log["pageEnded"] = (log["pageEnded"] as? Int ?? 0) + 1
    }

    /// The app goes to the background: the page under way may finish (about 30 s); after that the activity says "paused".
    func didEnterBackground() {
        guard #available(iOS 16.2, *), let activity = activity as? Activity<PaperMirrorActivityAttributes>, activity.content.state.running else { return }
        endBackground()
        // The system ends an app that does not hand its time back at once when it runs out — so nothing is
        // awaited here (on a slow machine the app was killed while the activity was being updated, and the
        // run with it). The activity is told a few seconds before instead.
        background = UIApplication.shared.beginBackgroundTask(withName: "PaperMirror.whole") { [weak self] in
            MainActor.assumeIsolated { self?.endBackground() }
        }
        pausing?.cancel()
        pausing = Task { @MainActor [weak self] in
            while !Task.isCancelled, UIApplication.shared.backgroundTimeRemaining > Self.pauseBefore {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
            guard !Task.isCancelled, let self, UIApplication.shared.applicationState == .background else { return }
            var s = activity.content.state
            guard s.running else { return }
            self.outOfTime = true
            s.paused = true
            await activity.update(ActivityContent(state: s, staleDate: nil))
        }
    }

    /// Seconds of background time left when the activity says "paused".
    static let pauseBefore: TimeInterval = 6

    private func endBackground() {
        guard background != .invalid else { return }
        let task = background
        background = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }

    /// Back in the foreground: the translation goes on; so does the activity.
    func didBecomeActive() {
        pausing?.cancel()
        pausing = nil
        outOfTime = false
        endBackground()
        guard #available(iOS 16.2, *), let activity = activity as? Activity<PaperMirrorActivityAttributes> else { return }
        // M5f: a page that finished while the reader was away has been seen; the reader shows it now.
        if single != nil, !activity.content.state.running {
            endPage()
            return
        }
        guard activity.content.state.paused else { return }
        var s = activity.content.state
        s.paused = false
        Task { await activity.update(ActivityContent(state: s, staleDate: nil)) }
    }
}
