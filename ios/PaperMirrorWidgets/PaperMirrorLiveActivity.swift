// TRACE 6.0 (iOS M5d, M5f): the Live Activity's views. Restrained: the whole
// paper (changes once per page) or, M5f, the page being translated (the same
// ring as under the reader's title); numbers are tabular; colours are the
// plugin's states. Seen only while the app is away (the system hides it in the
// island while PaperMirror is on screen).
// Where the Dynamic Island is narrow (iOS 27: isDynamicIslandLimitedInWidth —
// landscape, iPhone Duo's side island, several activities), one ring with a
// number, nothing else.
import ActivityKit
import SwiftUI
import WidgetKit

@main
struct PaperMirrorWidgets: WidgetBundle {
    var body: some Widget { PaperMirrorLiveActivity() }
}

struct Ring: View {
    let state: PaperMirrorActivityAttributes.ContentState
    var size: CGFloat
    var center: String? = nil

    var body: some View {
        ZStack {
            Circle().stroke(Color.primary.opacity(0.18), lineWidth: size * 0.14)
            Circle()
                .trim(from: 0, to: max(0.04, state.fraction))
                .stroke(ActivityRing.color(state), style: StrokeStyle(lineWidth: size * 0.14, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if let center {
                Text(verbatim: center).font(.system(size: size * 0.42, weight: .semibold).monospacedDigit()).minimumScaleFactor(0.5)
            }
        }
        .frame(width: size, height: size)
    }
}

/// The ring's centre in the narrow island: pages done (the page's number for one page), ✓ when finished, ! when something stayed or failed.
private func centre(_ s: PaperMirrorActivityAttributes.ContentState) -> String {
    if s.finished { return s.failed > 0 || s.error ? "!" : "✓" }
    return s.single ? "\(s.page)" : "\(s.done)"
}

/// The one line under the title (Lock Screen, expanded island).
struct StateLine: View {
    let state: PaperMirrorActivityAttributes.ContentState

    var body: some View {
        if state.single {
            if state.error { Text("第 \(state.page) 页没译成") }
            else if state.finished { state.failed > 0 ? Text("第 \(state.page) 页已译 · \(state.failed) 处保留原文") : Text("第 \(state.page) 页已译") }
            else if state.paused { Text("已暂停：回到 App 继续翻译第 \(state.page) 页") }
            else { Text("正在翻译第 \(state.page) 页…") }
        } else if state.paused {
            Text("已暂停：回到 App 继续 · 已译 \(state.done)/\(state.total) 页")
        } else if state.failed > 0 {
            Text("已译 \(state.done)/\(state.total) 页 · \(state.failed) 页没译成")
        } else {
            Text("已译 \(state.done)/\(state.total) 页")
        }
    }
}

/// The island's two compact sides, drawn for a normal or (iOS 27) a width-limited island.
private struct CompactSide: View {
    let state: PaperMirrorActivityAttributes.ContentState
    let leading: Bool
    let limited: Bool

    var body: some View {
        if leading {
            if limited {
                Ring(state: state, size: 24, center: centre(state))
            } else {
                HStack(spacing: 4) {
                    if state.single {
                        Image(systemName: "character.bubble.fill")
                        Text("第 \(state.page) 页").monospacedDigit()
                    } else {
                        Image(systemName: "book.fill")
                        Text(verbatim: "\(state.done)/\(state.total)").monospacedDigit()
                    }
                }
                .font(.caption2.weight(.semibold))
            }
        } else if limited {
            EmptyView()
        } else {
            Ring(state: state, size: 16)
        }
    }
}

#if PM_SDK_27_1
/// iOS 27: the island tells us when it is narrow (a camera or another activity beside it).
@available(iOS 27.0, *)
private struct LimitedAwareSide: View {
    let state: PaperMirrorActivityAttributes.ContentState
    let leading: Bool
    @Environment(\.isDynamicIslandLimitedInWidth) private var limited

    var body: some View {
        CompactSide(state: state, leading: leading, limited: limited)
    }
}
#endif

private struct Compact: View {
    let state: PaperMirrorActivityAttributes.ContentState
    let leading: Bool

    var body: some View {
        #if PM_SDK_27_1
        if #available(iOS 27.0, *) {
            LimitedAwareSide(state: state, leading: leading)
        } else {
            CompactSide(state: state, leading: leading, limited: false)
        }
        #else
        CompactSide(state: state, leading: leading, limited: false)
        #endif
    }
}

struct CompactLeading: View {
    let state: PaperMirrorActivityAttributes.ContentState
    var body: some View { Compact(state: state, leading: true) }
}

struct CompactTrailing: View {
    let state: PaperMirrorActivityAttributes.ContentState
    var body: some View { Compact(state: state, leading: false) }
}

struct LockScreenView: View {
    let title: String
    let state: PaperMirrorActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 14) {
            Ring(state: state, size: 40, center: centre(state))
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: title).font(.headline).lineLimit(1)
                ProgressView(value: state.fraction).tint(ActivityRing.color(state))
                StateLine(state: state)
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            }
        }
        .padding(16)
    }
}

struct PaperMirrorLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: PaperMirrorActivityAttributes.self) { context in
            LockScreenView(title: context.attributes.title, state: context.state)
                .widgetURL(PaperMirrorActivityAttributes.link(file: context.attributes.file, page: context.state.page))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Ring(state: context.state, size: 44, center: centre(context.state)).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: context.attributes.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        StateLine(state: context.state).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    // One large target (44 pt): back to the page under way.
                    Link(destination: PaperMirrorActivityAttributes.link(file: context.attributes.file, page: context.state.page)) {
                        Group {
                            if context.state.page > 0 { Label("打开第 \(context.state.page) 页", systemImage: "doc.text") } else { Label("打开论文", systemImage: "doc.text") }
                        }
                            .font(.callout.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Color.white.opacity(0.14), in: Capsule())
                    }
                }
            } compactLeading: {
                CompactLeading(state: context.state)
            } compactTrailing: {
                CompactTrailing(state: context.state)
            } minimal: {
                Ring(state: context.state, size: 22, center: centre(context.state))
            }
            .widgetURL(PaperMirrorActivityAttributes.link(file: context.attributes.file, page: context.state.page))
            .keylineTint(ActivityRing.color(context.state))
        }
    }
}
