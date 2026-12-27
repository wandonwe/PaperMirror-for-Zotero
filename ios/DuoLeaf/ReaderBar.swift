// The reader's controls at the foot (0.3: a file of its own): in the middle of the page they belong to, one glass
// capsule — which language the page shows, where it is, how it looks — and beside it the one action there may be.
// Reading down, only the page's number stays, between the columns.
import SwiftUI

struct ReaderBar: View {
    @ObservedObject var state: ReaderState
    @Binding var original: Bool
    /// iPad: the printed leaf is put away.
    @Binding var single: Bool
    let roomForTwo: Bool
    let spread: Bool
    /// The section a page is in, said while the pages are turned over.
    let section: (Int) -> String?
    let pictures: PagePictures?
    let action: ReaderView.MainAction?
    let act: (ReaderView.MainAction) -> Void
    let look: () -> Void
    let jump: (Int) -> Void
    /// The bars back.
    let show: () -> Void

    @State private var turning = false
    @State private var at = 1.0
    @State private var faint = false
    @Namespace private var glass

    /// The page in view shows its translation (or would, with the original switched on).
    private var hasTranslation: Bool { state.translatedPages.contains(state.page) }
    /// Nothing to switch to before the first translation, nor beside the printed leaf.
    private var switches: Bool { !spread && (!state.translatedPages.isEmpty || state.ring?.isUnderWay == true) }
    /// The ring only while there is something to say.
    private var ring: RingState? { state.ring == .done ? nil : state.ring }

    var body: some View {
        PMGlassContainer(spacing: 12) {
            if state.chromeHidden { small } else { full }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .animation(.spring(response: 0.35, dampingFraction: 0.85), value: turning)
        #if DEBUG
        // `-PMTurn`: the pages being turned over, for the gallery.
        .onChange(of: state.page) { page in if ProcessInfo.processInfo.arguments.contains("-PMTurn") { (at, turning) = (Double(page), true) } }
        #endif
        .animation(.spring(response: 0.35, dampingFraction: 0.85), value: switches)
        // As the system's own bars: the controls stop growing before they hide the page.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private var small: some View {
        HStack(spacing: 10) {
            if let back = state.jumpBack { backButton(back) }
            Button(action: show) {
                HStack(spacing: 6) {
                    if let ring { ProgressRing(state: ring, size: 12) }
                    Text(verbatim: "\(state.page)/\(state.pages)").font(.footnote.monospacedDigit())
                }
                .padding(.horizontal, 12).frame(minHeight: 32)
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.primary)
            .pmGlass(in: Capsule(), interactive: true)
            .pmGlassID("page", in: glass)
            .accessibilityLabel(Text("第 \(state.page) 页，共 \(state.pages) 页"))
            .accessibilityIdentifier("pageIndicator")
            // It lies over the text; once the page is known it steps back.
            .opacity(faint ? 0.3 : 1)
            .animation(.easeInOut(duration: 0.4), value: faint)
            .task(id: state.page) {
                faint = false
                try? await Task.sleep(nanoseconds: 1_200_000_000)
                if !Task.isCancelled { faint = true }
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var full: some View {
        VStack(spacing: 12) {
            if let back = state.jumpBack, !turning { backButton(back) }
            if turning { slider }
            HStack(spacing: 10) {
                HStack(spacing: 0) {
                    if roomForTwo { leaves }
                    if switches { language }
                    page
                    appearance
                }
                .buttonStyle(.plain)
                .foregroundStyle(.primary)
                .pmGlass(in: Capsule(), interactive: true)
                .pmGlassID("page", in: glass)
                if let action { actionButton(action) }
            }
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: The capsule

    private var language: some View {
        // A page not translated yet has nothing to switch to: it is translated.
        LanguageSwitch(original: Binding(get: { original || !hasTranslation }, set: { on in
            if hasTranslation { original = on } else if state.ring?.isUnderWay != true { act(.page) }
        }))
        .opacity(hasTranslation ? 1 : 0.55)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(!hasTranslation ? Text("翻译本页") : original ? Text("显示译文") : Text("显示原文"))
        .accessibilityIdentifier("originalToggle")
        .transition(.opacity)
    }

    private var page: some View {
        Button {
            at = Double(state.page)
            turning.toggle()
        } label: {
            HStack(spacing: 6) {
                if let ring { ProgressRing(state: ring, size: 12) }
                (Text(verbatim: "\(state.page)").fontWeight(.semibold) + Text(verbatim: " / \(state.pages)").foregroundColor(.secondary))
                    .font(.subheadline.monospacedDigit()).lineLimit(1).fixedSize()
            }
            .padding(.horizontal, 12)
            .frame(minWidth: 60, minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(Text("第 \(state.page) 页，共 \(state.pages) 页"))
        .accessibilityIdentifier("pageIndicator")
    }

    private var appearance: some View {
        Button(action: look) {
            // Not the "textformat" symbol: in Chinese it is drawn as the word 格式.
            Text(verbatim: "Aa")
                .font(.body.weight(.medium))
                .fixedSize()
                .padding(.leading, 8)
                .padding(.trailing, 14)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text("外观"))
        .accessibilityIdentifier("lookButton")
    }

    /// Both leaves, or the translated page alone and larger.
    private var leaves: some View {
        HStack(spacing: 0) {
            ForEach([false, true], id: \.self) { alone in
                let on = single == alone
                Button { single = alone } label: {
                    Image(systemName: alone ? "rectangle.portrait" : "book")
                        .font(.body.weight(.medium))
                        .foregroundStyle(on ? Color.primary : Color.secondary)
                        .frame(width: 40, height: 32)
                        .background { if on { Capsule().fill(Color.primary.opacity(0.10)) } }
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(alone ? Text("单页") : Text("双叶"))
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier(alone ? "leavesSingle" : "leavesBoth")
            }
        }
        .padding(.leading, 6)
    }

    // MARK: Turning the pages over

    private var slider: some View {
        VStack(spacing: 12) {
            PagePeek(page: Int(at), pages: state.pages, section: section(Int(at)), pictures: pictures)
            HStack(spacing: 12) {
                Text(verbatim: "1").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                Slider(value: $at, in: 1...Double(max(state.pages, 2)), step: 1) { editing in if !editing { jump(Int(at)) } }
                    .tint(DuoleafTheme.accentShape)
                Text(verbatim: "\(state.pages)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(18)
        .frame(maxWidth: 420)
        .pmGlass(in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .pmGlassID("slider", in: glass)
    }

    private func backButton(_ back: JumpBack) -> some View {
        Button { jump(back.page) } label: {
            Label("回到第 \(back.page) 页", systemImage: "arrow.uturn.backward")
                .font(.footnote.weight(.medium))
                .padding(.horizontal, 14).frame(minHeight: 36)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.primary)
        .pmGlass(in: Capsule(), interactive: true)
        .pmGlassID("back", in: glass)
        .transition(.opacity)
        .accessibilityIdentifier("jumpBack")
    }

    // MARK: The one action

    private func actionButton(_ action: ReaderView.MainAction) -> some View {
        Button { act(action) } label: {
            // The page number stays whole; where there is no room the button says less.
            ViewThatFits(in: .horizontal) {
                Label { Self.words(action) } icon: { Image(systemName: Self.symbol(action)) }
                Self.words(action)
                Self.short(action)
            }
            .lineLimit(1)
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 4)
        }
        .pmProminentButton()
        .controlSize(.large)
        .disabled(state.viewBusy || state.retrying == state.page)
        .accessibilityLabel(Self.words(action))
        .accessibilityIdentifier("translateButton")
        .pmGlassID("bar", in: glass)
        .transition(.opacity)
    }

    private static func words(_ action: ReaderView.MainAction) -> Text {
        switch action {
        case .paper: return Text("翻译这篇")
        case .page: return Text("翻译本页")
        case .retryPage: return Text("重试")
        case .retryMissing(let count): return Text("重试 \(count) 段")
        }
    }
    private static func short(_ action: ReaderView.MainAction) -> Text {
        switch action {
        case .paper, .page: return Text("翻译")
        case .retryPage, .retryMissing: return Text("重试")
        }
    }
    private static func symbol(_ action: ReaderView.MainAction) -> String {
        switch action {
        case .paper, .page: return "character.bubble.fill"
        case .retryPage, .retryMissing: return "arrow.clockwise"
        }
    }
}

/// The page under the finger, before going there.
private struct PagePeek: View {
    let page: Int
    let pages: Int
    let section: String?
    let pictures: PagePictures?
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?

    var body: some View {
        VStack(spacing: 8) {
            Group {
                if let image { Image(uiImage: image).resizable().aspectRatio(contentMode: .fit) } else { Color.white.aspectRatio(1 / 1.38, contentMode: .fit) }
            }
            .frame(height: 168)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.14), radius: 8, y: 4)
            VStack(spacing: 1) {
                Text("第 \(page) 页").font(.subheadline.weight(.semibold)).monospacedDigit()
                Text(verbatim: section ?? " ").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .task(id: page) {
            guard let pictures else { return }
            if let known = pictures.cached(page) { image = known; return }
            // Only where the finger rests.
            try? await Task.sleep(nanoseconds: 50_000_000)
            guard !Task.isCancelled else { return }
            let drawn = await pictures.image(page, width: 130 * scale)
            if !Task.isCancelled { image = drawn }
        }
        .accessibilityHidden(true)
    }
}
