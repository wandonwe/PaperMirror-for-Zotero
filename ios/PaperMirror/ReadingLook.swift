// TRACE 6.0 (Books-B): how the paper looks while reading — three light papers
// (as printed, cotton, warm) and the sheet to choose one. The colour is
// multiplied over the page (reader.html), so ink stays black and a figure
// keeps its colours but for the paper's own tint.
import SwiftUI
import UIKit

/// The paper as printed, or its text in one column.
enum ReadingView: String {
    case page, text
    static let key = "PaperMirror.readingView"
    static let sizeKey = "PaperMirror.textSize"
    static let added = -3...9

    /// CSS px: the system's body size with what the reader added; never so small as the printed page was.
    static func size(body: CGFloat, added: Int) -> Int {
        max(13, min(40, Int(body.rounded()) + min(Self.added.upperBound, max(Self.added.lowerBound, added))))
    }
}

enum PaperTheme: String, CaseIterable, Identifiable {
    case original, cotton, warm
    static let key = "PaperMirror.paperTheme"
    var id: String { rawValue }

    init(saved: String) { self = PaperTheme(rawValue: saved) ?? .original }

    var name: LocalizedStringKey {
        switch self {
        case .original: return "原纸"
        case .cotton: return "棉纸"
        case .warm: return "暖黄"
        }
    }

    /// The paper itself (reader.html's --pm-tint).
    var tint: UInt32 {
        switch self {
        case .original: return 0xFFFFFF
        case .cotton: return 0xFAF6EC
        case .warm: return 0xF4EAD3
        }
    }

    /// Behind the pages (reader.html's --pm-desk); by night the same dark desk for all.
    private var desk: UInt32 {
        switch self {
        case .original: return 0xEDF0F4
        case .cotton: return 0xE8E4DC
        case .warm: return 0xDFD7C7
        }
    }

    var tintColor: Color { Color(uiColor: Self.rgb(tint)) }
    var deskColor: UIColor {
        self == .original ? DuoleafTheme.readerCanvas : UIColor { [desk] in $0.userInterfaceStyle == .dark ? Self.rgb(0x0D0F14) : Self.rgb(desk) }
    }

    /// The reading view's paper (ios.css --pm-sheet); by night the same dark one for all.
    var sheetColor: UIColor {
        let day: UInt32 = self == .original ? 0xFCFBF9 : tint
        return UIColor { $0.userInterfaceStyle == .dark ? Self.rgb(0x0D0F14) : Self.rgb(day) }
    }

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
    @Binding var original: Bool
    @Binding var fitText: Bool
    /// Not in an open book: the leaf beside it has its margins.
    var canFit = true
    @Binding var asText: Bool
    @Binding var addedSize: Int

    var body: some View {
        VStack(spacing: 20) {
            Picker(selection: $asText) {
                Text("正文").tag(true)
                Text("版面").tag(false)
            } label: { Text("阅读方式") }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("viewPicker")
            HStack(spacing: 18) {
                ForEach(PaperTheme.allCases) { paper in
                    let chosen = PaperTheme(saved: theme) == paper
                    Button { theme = paper.rawValue } label: {
                        VStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(paper.tintColor)
                                .overlay(VStack(alignment: .leading, spacing: 5) {
                                    ForEach([0.9, 1.0, 0.95, 0.6], id: \.self) { share in
                                        GeometryReader { g in Capsule().fill(.black.opacity(0.65)).frame(width: g.size.width * share) }.frame(height: 2.5)
                                    }
                                }.padding(.horizontal, 14))
                                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(chosen ? Color.accentColor : Color.primary.opacity(0.15), lineWidth: chosen ? 2.5 : 1))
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
            Picker(selection: $original) {
                Text("译文").tag(false)
                Text("原文").tag(true)
            } label: { Text("显示方式") }
                .pickerStyle(.segmented)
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
