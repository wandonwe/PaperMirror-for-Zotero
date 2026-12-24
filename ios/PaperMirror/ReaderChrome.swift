// TRACE 6.0 (iOS M5b): the reader's controls, after Apple's Liquid Glass
// design: one glass group at the bottom (original / translation, Translate,
// the page and its slider, morphing into each other), a status capsule at the
// top with the plugin's five-colour progress ring (src/ui/statusCapsule.ts) and
// the action the state calls for, and a small capsule while reading down.
import SwiftUI

/// The plugin's ring colours: each one a state, never decoration (statusCapsule.ts --pm-ring-*).
enum RingState: Equatable {
    case translating(Double)   // #6C9BFF, the share translated
    case layout                // #8B7CF6
    case done                  // #37C871
    case partial(Int)          // #F5A623, n blocks kept in the original
    case failed(String)        // #FF6B6B, the error code

    var color: Color {
        switch self {
        case .translating: return Color(red: 0x6C / 255, green: 0x9B / 255, blue: 0xFF / 255)
        case .layout: return Color(red: 0x8B / 255, green: 0x7C / 255, blue: 0xF6 / 255)
        case .done: return Color(red: 0x37 / 255, green: 0xC8 / 255, blue: 0x71 / 255)
        case .partial: return Color(red: 0xF5 / 255, green: 0xA6 / 255, blue: 0x23 / 255)
        case .failed: return Color(red: 0xFF / 255, green: 0x6B / 255, blue: 0x6B / 255)
        }
    }

    /// How much of the ring is drawn: the real share while translating, whole otherwise (never a spinner).
    var progress: Double {
        if case let .translating(p) = self { return min(1, max(0.04, p)) }
        return 1
    }

    /// What the state asks of the reader, if anything.
    enum Action: Equatable { case settings, retry }
    var action: Action? {
        guard case let .failed(code) = self else { return nil }
        switch code {
        case "NO_API_KEY", "INVALID_API_KEY", "INVALID_MODEL", "HTTP_INSECURE": return .settings
        case "RATE_LIMITED", "NETWORK", "TIMEOUT", "UNKNOWN", "BAD_RESPONSE": return .retry
        default: return nil
        }
    }

    /// M5e: a quiet state goes under the title; one that asks for something (settings, retry) or a page error, in the capsule.
    static func belongsInTitle(error: String?, ring: RingState?) -> Bool { error == nil && ring?.action == nil }

    /// The state of a page from what the reader page reported about it.
    static func of(_ e: [String: Any]) -> RingState? {
        if let code = e["error"] as? String { return .failed(code) }
        if let committed = e["overlay.committed"] as? Int, let replaceable = e["overlay.replaceable"] as? Int {
            let kept = max(0, replaceable - committed)
            return kept > 0 ? .partial(kept) : .done
        }
        switch e["status"] as? String {
        case "done": return .layout
        case "error": return .failed("UNKNOWN")
        case .some:
            let done = Double(e["translated"] as? Int ?? 0), all = Double(e["blocks"] as? Int ?? 0)
            return .translating(all > 0 ? done / all : 0)
        default: return nil
        }
    }
}

/// The ring itself: a track and the arc in the state's colour, the arc animated as it grows.
struct ProgressRing: View {
    let state: RingState
    var size: CGFloat = 16
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().stroke(Color.primary.opacity(0.14), lineWidth: size * 0.16)
            Circle()
                .trim(from: 0, to: state.progress)
                .stroke(state.color, style: StrokeStyle(lineWidth: size * 0.16, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(reduceMotion ? nil : .easeOut(duration: 0.35), value: state.progress)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The capsule at the top: ring, line, and the action the state calls for. Swiped up, it goes until the state changes.
struct StatusCapsule: View {
    let ring: RingState?
    let line: String
    let openSettings: () -> Void
    let retry: () -> Void
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            if let ring { ProgressRing(state: ring) }
            Text(line).font(.footnote).lineLimit(2)
            switch ring?.action {
            case .settings?:
                Button("去设置", action: openSettings).font(.footnote.weight(.semibold)).pmGlassButton().controlSize(.mini)
            case .retry?:
                Button("重试", action: retry).font(.footnote.weight(.semibold)).pmGlassButton().controlSize(.mini)
            case nil:
                EmptyView()
            }
        }
        .padding(.leading, 12).padding(.trailing, ring?.action == nil ? 14 : 6).padding(.vertical, 7)
        .pmGlass(in: Capsule())
        .gesture(DragGesture(minimumDistance: 12).onEnded { if $0.translation.height < -12 { dismiss() } })
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("translationProgress")
    }
}

/// M5e: the reader's title with the page's state under it — the plugin's ring and one quiet line,
/// the way Apple's apps put a subtitle under the title (Mail, Notes).
struct ReaderTitle: View {
    let title: String
    let ring: RingState?
    let line: String?

    var body: some View {
        VStack(spacing: 1) {
            Text(verbatim: title)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .truncationMode(.middle)
            if let line {
                HStack(spacing: 4) {
                    if let ring { ProgressRing(state: ring, size: 9) }
                    Text(line).lineLimit(1)
                }
                .font(.caption2)
                .foregroundStyle(.secondary)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("translationProgress")
                .transition(.opacity)
            }
        }
        .frame(maxWidth: 260)
        .animation(.easeInOut(duration: 0.2), value: line)
        .accessibilityElement(children: .contain)
    }
}

/// M5e, Books-B: the page's edge fades into a blur under the bars (Apple's scroll edge effect,
/// drawn here because the page scrolls inside the web view). Reduce Transparency: the system makes the
/// material opaque.
struct EdgeFade: View {
    var edge: VerticalEdge
    var height: CGFloat

    var body: some View {
        VStack(spacing: 0) {
            if edge == .bottom { Spacer(minLength: 0) }
            Rectangle()
                .fill(.ultraThinMaterial)
                .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black.opacity(0.85), location: 0.55), .init(color: .black, location: 1)],
                                     startPoint: edge == .bottom ? .top : .bottom, endPoint: edge == .bottom ? .bottom : .top))
                .frame(height: max(0, height))
            if edge == .top { Spacer(minLength: 0) }
        }
        .ignoresSafeArea(edges: .vertical) // not sideways: in an open book the printed leaf is there
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
