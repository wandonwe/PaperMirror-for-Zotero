// TRACE 6.0 (Books-B): how the paper looks while reading — three light papers
// (as printed, cotton, warm), a dark one (0.2: quiet) and the sheet to choose one.
// A light colour is multiplied over the page (reader.html), so ink stays black and a figure
// keeps its colours but for the paper's own tint; the quiet paper turns ink and paper over, not the figures.
import SwiftUI
import UIKit

/// The paper as printed, or its text in one column.
enum ReadingView: String {
    case page, text
    static let key = "DuoLeaf.readingView"
    static let sizeKey = "DuoLeaf.textSize"
    static let added = -3...9

    /// CSS px: the system's body size with what the reader added; never so small as the printed page was.
    static func size(body: CGFloat, added: Int) -> Int {
        max(13, min(40, Int(body.rounded()) + min(Self.added.upperBound, max(Self.added.lowerBound, added))))
    }
}

enum PaperTheme: String, CaseIterable, Identifiable {
    case original, cotton, warm, quiet
    static let key = "DuoLeaf.paperTheme"
    var id: String { rawValue }

    init(saved: String) { self = PaperTheme(rawValue: saved) ?? .original }

    /// By night the quiet paper comes by itself, unless the reader switched that off.
    static let autoQuietKey = "DuoLeaf.autoQuietPaper"
    static func shown(saved: String, night: Bool, autoQuiet: Bool) -> PaperTheme { night && autoQuiet ? .quiet : PaperTheme(saved: saved) }

    /// Tapping a paper shows it now: a light one by night also ends the quiet paper's coming by itself.
    static func chosen(_ paper: PaperTheme, night: Bool, autoQuiet: Bool) -> (saved: PaperTheme?, autoQuiet: Bool) {
        guard night, autoQuiet else { return (paper, autoQuiet) }
        return paper == .quiet ? (nil, true) : (paper, false)
    }

    /// What lies over the paper is drawn for it, not for the system's day or night: dark ink on a light one.
    var scheme: ColorScheme { self == .quiet ? .dark : .light }

    var name: LocalizedStringKey {
        switch self {
        case .original: return "原纸"
        case .cotton: return "棉纸"
        case .warm: return "暖黄"
        case .quiet: return "静夜"
        }
    }

    /// The paper itself (reader.html's --pm-tint).
    var tint: UInt32 {
        switch self {
        case .original: return 0xFFFFFF
        case .cotton: return 0xFAF6EC
        case .warm: return 0xF4EAD3
        case .quiet: return 0x17191E
        }
    }

    /// Behind the pages (reader.html's --pm-desk).
    private var desk: UInt32 {
        switch self {
        case .original: return 0xEDF0F4
        case .cotton: return 0xE8E4DC
        case .warm: return 0xDFD7C7
        case .quiet: return 0x0B0D11
        }
    }

    var tintColor: Color { Color(uiColor: Self.rgb(tint)) }
    var deskColor: UIColor { Self.rgb(desk) }

    /// The reading view's paper (ios.css --pm-sheet).
    var sheetColor: UIColor { Self.rgb(self == .original ? 0xFCFBF9 : tint) }

    private static func rgb(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// The room the bars take over the page. The page is told once per width and keeps it while the bars
/// come and go, so nothing moves under the reader's eyes.
struct BarInsets: Equatable {
    var width: CGFloat = 0
    var top: CGFloat = 0
    /// The floating controls (44 pt and their margin) above the home indicator.
    var bottom: CGFloat = 0
    /// iPhone Duo: the bar stands at the side, and the page beside it.
    var trailing: CGFloat = 0

    /// `width`: the whole window's, whatever the bars take of it.
    func following(width: CGFloat, safeTop: CGFloat, safeBottom: CGFloat, safeTrailing: CGFloat = 0, barsHidden: Bool) -> BarInsets {
        let bottom = safeBottom + 68
        if width != self.width { return BarInsets(width: width, top: safeTop, bottom: bottom, trailing: safeTrailing) }
        // Hidden, or on their way in: the bars' full height is known already.
        return barsHidden ? self : BarInsets(width: width, top: max(top, safeTop), bottom: max(self.bottom, bottom), trailing: max(trailing, safeTrailing))
    }
}

/// The paper and what is on it, beside the page it changes.
struct LookSheet: View {
    @Binding var theme: String
    @Binding var autoQuiet: Bool
    @Binding var fitText: Bool
    /// Not in an open book: the leaf beside it has its margins.
    var canFit = true
    @Binding var asText: Bool
    @Binding var addedSize: Int
    @Environment(\.colorScheme) private var system

    private var shown: PaperTheme { .shown(saved: theme, night: system == .dark, autoQuiet: autoQuiet) }
    private func choose(_ paper: PaperTheme) {
        let next = PaperTheme.chosen(paper, night: system == .dark, autoQuiet: autoQuiet)
        if let saved = next.saved { theme = saved.rawValue }
        autoQuiet = next.autoQuiet
    }

    var body: some View {
        VStack(spacing: 20) {
            Picker(selection: $asText) {
                Text("正文").tag(true)
                Text("版面").tag(false)
            } label: { Text("阅读方式") }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("viewPicker")
            HStack(spacing: 14) {
                ForEach(PaperTheme.allCases) { paper in
                    let chosen = shown == paper
                    Button { choose(paper) } label: {
                        VStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(paper.tintColor)
                                .overlay(VStack(alignment: .leading, spacing: 5) {
                                    ForEach([0.9, 1.0, 0.95, 0.6], id: \.self) { share in
                                        GeometryReader { g in Capsule().fill(paper == .quiet ? Color.white.opacity(0.75) : Color.black.opacity(0.65)).frame(width: g.size.width * share) }.frame(height: 2.5)
                                    }
                                }.padding(.horizontal, 14))
                                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(chosen ? DuoleafTheme.accentShape : Color.primary.opacity(0.15), lineWidth: chosen ? 2.5 : 1))
                                .frame(height: 64)
                            Text(paper.name).font(.footnote.weight(chosen ? .semibold : .regular)).foregroundStyle(chosen ? Color.accentColor : Color.primary)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("paper-\(paper.rawValue)")
                }
            }
            Toggle(isOn: $autoQuiet) { Text("随深色模式自动切换静夜") }.accessibilityIdentifier("autoQuietToggle")
            if asText {
                Stepper(value: $addedSize, in: ReadingView.added) { Text("字号") }.accessibilityIdentifier("textSize")
            } else if canFit { Toggle(isOn: $fitText) { Text("贴合正文（去掉页边）") }.accessibilityIdentifier("fitToggle") }
        }
        .padding(.horizontal, 24)
        .padding(.top, 30)
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(326)])
        .presentationDragIndicator(.visible)
        .modifier(PageBehindStaysLive())
        .modifier(PaperSheet())
        .tint(DuoleafTheme.switchOn)
        .frame(minWidth: 340, idealWidth: 420, minHeight: 220, idealHeight: canFit || asText ? 292 : 248) // a popover on iPad
    }
}

/// The page behind the sheet stays bright and can be scrolled, to see the paper change (iOS 16.4+).
private struct PageBehindStaysLive: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationBackgroundInteraction(.enabled(upThrough: .height(326)))
        } else {
            content
        }
    }
}
