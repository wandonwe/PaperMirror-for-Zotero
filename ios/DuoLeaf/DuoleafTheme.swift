// TRACE 6.0 (iOS brand: DuoLeaf 霜叶): the app's colours as semantic tokens —
// by day 碧海青玉 (deep-sea blue and jade, the light icon's two leaves), by night
// 霜叶红于二月花 (maple crimson and frost amber, the dark icon's). 0.3: the two leaves
// mean something — the left one is the original, the right one the translation (TwoLeaves.swift) — and
// the accent is the colour where they overlap (Assets.xcassets/AccentColor): what can be done. The reader's status ring keeps the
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

    // The accent by day is the green of the mark's right leaf, in three depths: as it is for shapes, deeper under white
    // words, deeper still for small words on white. By night all three are the maple amber #F0623A.
    /// Words and symbols: #11805B (4.9 : 1 on white), as the translation's.
    static let accent = Color.accentColor
    /// Shapes without words: the leaf's own green, #38C79B.
    static let accentShape = dynamic(light: 0x38C79B, dark: 0xF0623A)
    /// Under a button's white words: #1B9F72 (3.4 : 1).
    static let accentButton = dynamic(light: 0x1B9F72, dark: 0xF0623A)
    /// The original's leaf: sea blue / coral. Light enough by night, dark enough by day, to set small words in.
    static let original = dynamic(light: 0x1F62DE, dark: 0xF2796B)
    /// The translation's leaf: jade / amber.
    static let translation = dynamic(light: 0x11805B, dark: 0xE8954A)
    static func leaf(_ side: Leaf.Side) -> Color { side == .original ? original : translation }
    /// The library's background: pearl #F3F5F8 / winter obsidian #0D0F14.
    static let groupedCanvas = dynamic(light: 0xF3F5F8, dark: 0x0D0F14)
    /// Behind the reader's pages (reader.html's background): #EDF0F4 / #0D0F14.
    static let readerCanvas = UIColor { $0.userInterfaceStyle == .dark ? rgb(0x0D0F14) : rgb(0xEDF0F4) }
    /// A card on it: white / #1C1C1E, the system's own dark card.
    static let cardSurface = dynamic(light: 0xFFFFFF, dark: 0x1C1C1E)

    /// A sheet with a text to read.
    static let sheet = dynamic(light: 0xFDFDFC, dark: 0x1A1C20)

    // iOS library (2026-12-25): the accent is for main actions; what is done is soft green, by day and by night.
    /// Translated through, key saved: #17795A / #6FCF9F.
    static let done = dynamic(light: 0x17795A, dark: 0x6FCF9F)
    /// A switch that is on: the same green, deep enough for the white knob.
    static let switchOn = dynamic(light: 0x1E9E76, dark: 0x3F9E74)
    /// Something needs the reader (no key, a test that failed): amber. Red is for what deletes.
    static let warning = dynamic(light: 0xA65E00, dark: 0xF0A94B)
    /// A favourite's star.
    static let star = dynamic(light: 0xD19A1F, dark: 0xF2C14E)
    /// A cover's hairline, and by night a little shade over the white page.
    static let coverStroke = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor.white.withAlphaComponent(0.12) : UIColor.black.withAlphaComponent(0.10) })
    static let coverShade = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor.black.withAlphaComponent(0.08) : UIColor.clear })

    /// The settings' icons: one family of mineral colours (blue–jade by day, maple–amber by night)
    /// in place of the system's rainbow.
    enum SettingsPalette {
        static let provider = accentButton
        static let connection = dynamic(light: 0x12A8C9, dark: 0xEB4838)
        static let model = dynamic(light: 0x3878C7, dark: 0xD65C70)
        static let apiKey = dynamic(light: 0xD1871F, dark: 0xED9438)
        static let reading = dynamic(light: 0x1E9E76, dark: 0xF59A3E)
        static let references = dynamic(light: 0x3D8C85, dark: 0xB87557)
        static let language = dynamic(light: 0x148FC2, dark: 0xE8734D)
        static let privacy = dynamic(light: 0x45617F, dark: 0x7A879E)
        static let neutral = dynamic(light: 0x7A828F, dark: 0x707380)
    }
}
