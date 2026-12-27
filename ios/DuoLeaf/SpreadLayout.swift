// TRACE 6.0 (iOS M5c): the open book. Where there is room — a regular-width
// window at least 680 pt wide (iPhone Duo's inner display, iPad) — the paper
// as printed (PDFKit: vector, pinch to zoom) sits on the leading side and the
// translated pages on the trailing side, both on the same page. Between them a
// spine: on iPhone Duo, when it is partially folded, the system's folding
// region (ReservedRegion .division, iOS 27.1 SDK); elsewhere a 12 pt gutter.
// Nothing is laid across it. Narrower, the translated pages alone, as before;
// switching keeps the reader, its page and its translations (no reload).
import SwiftUI

enum SpreadLayout {
    /// Width from which the two leaves sit side by side (with a regular horizontal size class).
    static let minimumWidth: CGFloat = 680
    /// The gutter where the system reports no fold.
    static let gutter: CGFloat = 12

    struct Split: Equatable {
        let leading: CGFloat
        let spine: CGFloat
        let trailing: CGFloat
        /// Both pages are drawn this wide, so that a line stands at the same height on both leaves.
        var page: CGFloat { min(leading, trailing) }
        /// The spine is the device's fold (not the gutter).
        let fold: Bool
    }

    /// The leaves for a width, avoiding a fold given as an x-range of the container (if any).
    static func split(width: CGFloat, fold: ClosedRange<CGFloat>?) -> Split {
        if let fold, fold.lowerBound > width * 0.25, fold.upperBound < width * 0.75 {
            let spine = max(fold.upperBound - fold.lowerBound, gutter)
            let leading = fold.lowerBound
            return Split(leading: leading, spine: spine, trailing: max(0, width - leading - spine), fold: true)
        }
        let leaf = ((width - gutter) / 2).rounded(.down)
        return Split(leading: leaf, spine: gutter, trailing: width - leaf - gutter, fold: false)
    }

    static func isSpread(width: CGFloat, regular: Bool) -> Bool { regular && width >= minimumWidth }

    /// The gap between two pages, and over the first one (reader.ts GAP, reader.html #pages).
    static let pageGap: CGFloat = 8

    /// How far apart the same pages stand on the two leaves: the most, in points, of those both show.
    static func apart(_ a: [Int: CGRect], _ b: [Int: CGRect]) -> (top: CGFloat, width: CGFloat, pages: Int) {
        let both = Set(a.keys).intersection(b.keys)
        return (both.map { abs(a[$0]!.minY - b[$0]!.minY) }.max() ?? 0, both.map { abs(a[$0]!.width - b[$0]!.width) }.max() ?? 0, both.count)
    }
}

/// M5c: the system's fold, as an x-range of this view (iOS 27.1 SDK, iPhone Duo partially folded); nil elsewhere.
struct FoldReader: View {
    @Binding var fold: ClosedRange<CGFloat>?
    @Binding var width: CGFloat

    var body: some View {
        GeometryReader { proxy in
            Color.clear
                .onAppear { read(proxy) }
                .onChange(of: proxy.size) { _ in read(proxy) }
                // Bent or laid flat, the window keeps its size: the fold comes and goes by itself.
                .onChange(of: Self.fold(proxy)) { _ in read(proxy) }
        }
    }

    private func read(_ proxy: GeometryProxy) {
        width = proxy.size.width
        fold = Self.fold(proxy)
    }

    static func fold(_ proxy: GeometryProxy) -> ClosedRange<CGFloat>? {
        #if PM_SDK_27_1
        if #available(iOS 27.1, *) {
            let regions = proxy.reservedRegions(kind: .division).map(\.frame).filter { $0.height > $0.width }
            if let f = regions.first { return f.minX...f.maxX }
        }
        #endif
        return nil
    }
}

/// The spine between the leaves: a soft shadow on each side, like the gutter of a bound book.
struct Spine: View {
    let width: CGFloat
    var body: some View {
        LinearGradient(colors: [.black.opacity(0.10), .black.opacity(0.02), .black.opacity(0.10)], startPoint: .leading, endPoint: .trailing)
            .frame(width: width)
            .accessibilityHidden(true)
    }
}
