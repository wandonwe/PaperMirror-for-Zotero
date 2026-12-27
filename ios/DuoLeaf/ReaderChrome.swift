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

    /// Being translated or laid out: nothing to ask for yet.
    var isUnderWay: Bool {
        switch self {
        case .translating, .layout: return true
        default: return false
        }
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
        if let tally = PageTally(e) { return tally.kept > 0 ? .partial(tally.kept) : .done }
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

/// Where the reader is. On a phone: the section in view, and under it the page's state while there is something to say
/// (never "done": the page shows that itself), else the paper. Where there is room, the paper's title first.
/// A tap opens the contents.
struct ReaderTitle: View {
    let paper: String
    let section: String?
    let ring: RingState?
    let line: String?
    /// At the leading edge (iPad), else in the middle.
    let leading: Bool
    /// Always the same for a window. A title that grew once the paper's name was known was put off its place by the
    /// bar, under the buttons or out of sight.
    let width: CGFloat
    let open: () -> Void

    private var says: String? { ring == .done ? nil : line }
    private var main: String { leading ? paper : section ?? paper }
    private var under: String? { leading ? section : section == nil ? nil : paper }

    var body: some View {
        Button(action: open) {
            VStack(alignment: leading ? .leading : .center, spacing: 1) {
                HStack(spacing: 4) {
                    Text(verbatim: main)
                        .font(leading ? .paperTitle(.subheadline, for: main) : .subheadline.weight(.semibold))
                        .lineLimit(1)
                        .truncationMode(.tail)
                    if !leading { Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(.secondary) }
                }
                if let says {
                    HStack(spacing: 4) {
                        if let ring { ProgressRing(state: ring, size: 9) }
                        Text(says).lineLimit(1)
                    }
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("translationProgress")
                    .transition(.opacity)
                } else if let under {
                    Text(verbatim: under).font(.caption2).foregroundStyle(.secondary).lineLimit(1).transition(.opacity)
                }
            }
            .frame(width: width, alignment: leading ? .leading : .center)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.primary)
        .animation(.easeInOut(duration: 0.2), value: says)
        .animation(.easeInOut(duration: 0.2), value: main)
        .accessibilityElement(children: .combine)
        .accessibilityHint(Text("目录与页面"))
        .accessibilityIdentifier(leading ? "readerTitle" : "contentsButton")
    }
}

/// The title's place in the bar: beside the back button on iPad, in the middle on a phone.
struct TitleInBar: ViewModifier {
    let title: ReaderTitle
    let scheme: ColorScheme

    // The choice is made among the bar's items, never around `content`: another branch there is another reader, and its
    // page was loaded anew each time an iPhone Duo was opened or shut or an iPad window made narrow.
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.toolbar {
                if title.leading {
                    ToolbarItem(placement: .topBarLeading) { shown }.sharedBackgroundVisibility(.hidden)
                    // Else the system writes the title in the middle too.
                    ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
                } else {
                    ToolbarItem(placement: .principal) { shown }
                }
            }
        } else {
            content.toolbar { ToolbarItem(placement: .principal) { shown } }
        }
    }

    private var shown: some View { title.id(title.width).environment(\.colorScheme, scheme) }
}

/// M5e, Books-B: the page fades out under the bars at the top (Apple's scroll edge effect, drawn here because the
/// page scrolls inside the web view). 0.2: into the colour of the desk the paper lies on — a system material by night
/// was a grey smear on a white page.
struct EdgeFade: View {
    let desk: UIColor
    var height: CGFloat

    var body: some View {
        VStack(spacing: 0) {
            LinearGradient(stops: [0, 0.72, 0.82, 0.92, 1].map { at in
                // eased, so that no line shows where it ends
                .init(color: Color(uiColor: desk).opacity(at <= 0.72 ? 0.97 : 0.97 * pow((1 - at) / 0.28, 1.4)), location: at)
            }, startPoint: .top, endPoint: .bottom)
                .frame(height: max(0, height))
            Spacer(minLength: 0)
        }
        .ignoresSafeArea(edges: .vertical) // not sideways: in an open book the printed leaf is there
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
