// TRACE 6.0 (iOS M4d, M5b): the app's look, after Apple's current design
// language (Liquid Glass, iOS 26 and later): controls float on glass over the
// content; content stays flat. On iOS 16–25 the same places use system
// materials; with Reduce Transparency, an opaque background.
import SwiftUI

/// A floating surface: glass where available, a material before, opaque with Reduce Transparency.
private struct PMGlass<S: Shape>: ViewModifier {
    let shape: S
    let interactive: Bool
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        if reduceTransparency {
            content
                .background(Color(uiColor: .secondarySystemBackground), in: shape)
                .overlay(shape.stroke(Color.primary.opacity(0.25), lineWidth: 1))
        } else if #available(iOS 26.0, *) {
            content.glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            content
                .background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(Color.primary.opacity(0.08), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
        }
    }
}

extension View {
    /// A floating control surface (see PMGlass).
    func pmGlass<S: Shape>(in shape: S, interactive: Bool = false) -> some View {
        modifier(PMGlass(shape: shape, interactive: interactive))
    }

    /// M5b: an identity for glass shapes that merge and split inside a PMGlassContainer (iOS 26+; nothing before).
    @ViewBuilder
    func pmGlassID(_ id: String, in namespace: Namespace.ID) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffectID(id, in: namespace)
        } else {
            self
        }
    }

    /// The one prominent action on a screen.
    @ViewBuilder
    func pmProminentButton() -> some View {
        if #available(iOS 26.0, *) {
            self.buttonStyle(.glassProminent)
        } else {
            self.buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
        }
    }

    /// A secondary action on glass.
    @ViewBuilder
    func pmGlassButton() -> some View {
        if #available(iOS 26.0, *) {
            self.buttonStyle(.glass)
        } else {
            self.buttonStyle(.bordered).buttonBorderShape(.capsule)
        }
    }
}

extension View {
    /// M5e: a line under the navigation title (iOS 26 and later; nothing before).
    @ViewBuilder
    func pmNavigationSubtitle(_ text: Text?) -> some View {
        if #available(iOS 26.0, *), let text {
            self.navigationSubtitle(text)
        } else {
            self
        }
    }
}

/// M5b: glass shapes that sit together blend and morph as they appear and go (GlassEffectContainer on iOS 26+).
struct PMGlassContainer<Content: View>: View {
    var spacing: CGFloat = 10
    @ViewBuilder let content: () -> Content

    var body: some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content() }
        } else {
            content()
        }
    }
}

/// A Settings-style icon: a white SF Symbol on a colored rounded square, growing with Dynamic Type.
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
