// TRACE 6.0 (iOS brand: DuoLeaf 霜叶): the app's colours as semantic tokens —
// by day 碧海青玉 (deep-sea blue and jade, the light icon's two leaves), by night
// 霜叶红于二月花 (maple crimson and frost amber, the dark icon's). The accent
// itself is Assets.xcassets/AccentColor. The reader's status ring keeps the
// plugin's five state colours (ReaderChrome.RingState): those are states, not brand.
import SwiftUI
import UIKit

enum DuoleafTheme {
    private static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) })
    }

    private static func rgb(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }

    /// The accent: deep-sea blue #0866E8 by day, maple amber #F0623A by night.
    static let accent = Color.accentColor
    /// The library's background: pearl #F3F5F8 / winter obsidian #0D0F14.
    static let groupedCanvas = dynamic(light: 0xF3F5F8, dark: 0x0D0F14)
    /// Behind the reader's pages (reader.html's background): #EDF0F4 / #0D0F14.
    static let readerCanvas = UIColor { $0.userInterfaceStyle == .dark ? rgb(0x0D0F14) : rgb(0xEDF0F4) }
    /// A card on it: white / #1C1C1E, the system's own dark card.
    static let cardSurface = dynamic(light: 0xFFFFFF, dark: 0x1C1C1E)

    // iOS library (2026-12-25): the accent is for main actions and progress; what is done is soft green, by day and by night.
    /// Translated through, key saved: #17795A / #6FCF9F.
    static let done = dynamic(light: 0x17795A, dark: 0x6FCF9F)
    /// A switch that is on: the same green, deep enough for the white knob.
    static let switchOn = dynamic(light: 0x1E9E76, dark: 0x3F9E74)
    /// Something needs the reader (no key, a test that failed): amber. Red is for what deletes.
    static let warning = dynamic(light: 0xA65E00, dark: 0xF0A94B)
    /// Under the green on a cover's glass capsule, so it reads on a white page: white / deep green.
    static let badgeTint = Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(0x12261D).withAlphaComponent(0.72) : UIColor.white.withAlphaComponent(0.72) })
    /// A cover's hairline, and by night a little shade over the white page.
    static let coverStroke = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor.white.withAlphaComponent(0.12) : UIColor.black.withAlphaComponent(0.10) })
    static let coverShade = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor.black.withAlphaComponent(0.08) : UIColor.clear })
}
