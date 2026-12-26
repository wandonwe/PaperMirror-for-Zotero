// The settings' icons: white symbols on small tiles in one family of colours (DuoleafTheme.SettingsPalette),
// and the translation services' own.
import SwiftUI
import UIKit

struct SettingsIcon: View {
    let symbol: String
    let color: Color
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 29
    @ScaledMetric(relativeTo: .body) private var glyph: CGFloat = 14

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: glyph, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: side, height: side)
            .background(color.gradient, in: RoundedRectangle(cornerRadius: side * 0.24, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// A settings row's name with its icon.
struct SettingsLabel: View {
    let title: LocalizedStringKey
    let symbol: String
    let color: Color

    init(_ title: LocalizedStringKey, symbol: String, color: Color) {
        self.title = title
        self.symbol = symbol
        self.color = color
    }

    var body: some View {
        Label { Text(title) } icon: { SettingsIcon(symbol: symbol, color: color) }
    }
}

/// A service's own icon: the same files as the Zotero add-on (src/ui/brandIcons, by scripts/ios/provider-icons.py).
/// An OpenAI-compatible address is no company's: a server. The tile is light at night too: DeepL's navy and
/// others could not be made out on a dark one.
struct ProviderIcon: View {
    let id: String
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 29
    @ScaledMetric(relativeTo: .body) private var glyph: CGFloat = 12

    static func official(_ id: String) -> UIImage? { UIImage(named: "provider-\(id)") }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: side * 0.24, style: .continuous)
        Group {
            if let image = Self.official(id) {
                Image(uiImage: image).resizable().scaledToFit().padding(side * 0.17)
            } else {
                Image(systemName: "server.rack").font(.system(size: glyph, weight: .semibold)).foregroundStyle(Color.black.opacity(0.75))
            }
        }
        .frame(width: side, height: side)
        .background(Color(white: 0.945), in: shape)
        .clipShape(shape)
        .accessibilityHidden(true)
    }
}
