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

/// A service's own icon, from its official file if the build holds one (ios/PaperMirror/ProviderIcons/provider-<id>.png,
/// docs/ios/PROVIDER-ICONS.md); else its initials on a quiet tile. The app draws no logo of its own.
struct ProviderIcon: View {
    let id: String
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 29
    @ScaledMetric(relativeTo: .body) private var glyph: CGFloat = 12

    static func official(_ id: String) -> UIImage? { UIImage(named: "provider-\(id)") }

    private static let initials = ["openai": "O", "anthropic": "A", "gemini": "G", "deepseek": "DS", "qwen": "Q", "moonshot": "K", "zhipu": "Z",
                                   "openrouter": "OR", "siliconflow": "SF", "groq": "GQ", "deepl": "DL", "ollama": "OL"]

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: side * 0.24, style: .continuous)
        Group {
            if let image = Self.official(id) {
                Image(uiImage: image).resizable().scaledToFit()
            } else if let text = Self.initials[id] {
                Text(verbatim: text).font(.system(size: glyph, weight: .bold, design: .rounded)).foregroundStyle(Color.primary)
            } else {
                Image(systemName: "server.rack").font(.system(size: glyph, weight: .semibold)).foregroundStyle(Color.primary)
            }
        }
        .frame(width: side, height: side)
        .background(Color(.tertiarySystemFill), in: shape)
        .clipShape(shape)
        .accessibilityHidden(true)
    }
}
