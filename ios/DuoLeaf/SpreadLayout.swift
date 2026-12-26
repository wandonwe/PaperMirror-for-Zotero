// TRACE 6.0 (iOS M5c): the open book. Where there is room — a regular-width
// window at least 680 pt wide (iPhone Duo's inner display, iPad) — the paper
// as printed (PDFKit: vector, pinch to zoom) sits on the leading side and the
// translated pages on the trailing side, both on the same page. Between them a
// spine: on iPhone Duo, when it is partially folded, the system's folding
// region (ReservedRegion .division, iOS 27.1 SDK); elsewhere a 12 pt gutter.
// Nothing is laid across it. Narrower, the translated pages alone, as before;
// switching keeps the reader, its page and its translations (no reload).
import PDFKit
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

/// The leading leaf: the paper as printed, one page after another, on the same page as the translation.
struct OriginalPane: UIViewRepresentable {
    let document: URL
    /// The page at the top of the translated view (1-based) and how far down it is (0–1): the printed leaf shows the same.
    let page: Int
    var fraction: Double = 0
    /// How far the bars reach down over the window: the place above is just under them, on both leaves.
    var under: CGFloat = 0
    /// Books-B: behind the page, as behind the translation.
    var desk: UIColor = .secondarySystemBackground
    /// CI: where the printed leaf is.
    var placed: ((Int, Double) -> Void)?
    /// The reader scrolled the printed leaf: the page under the bars, and how far down it is.
    let moved: (Int, Double) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(moved: moved) }

    func makeUIView(context: Context) -> LeafView {
        let view = LeafView()
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.autoScales = true
        view.backgroundColor = desk
        view.document = PDFDocument(url: document)
        view.accessibilityIdentifier = "originalPane"
        context.coordinator.attach(view)
        update(context.coordinator, view)
        return view
    }

    func updateUIView(_ view: LeafView, context: Context) {
        view.backgroundColor = desk
        update(context.coordinator, view)
    }

    private func update(_ c: Coordinator, _ view: LeafView) {
        c.moved = moved
        c.placed = placed
        c.under = under
        c.show(page, fraction: fraction)
    }

    static func dismantleUIView(_ view: LeafView, coordinator: Coordinator) { coordinator.detach() }

    /// A PDFView that says when it has a new size (its first one, a rotation).
    final class LeafView: PDFView {
        var resized: (() -> Void)?
        private var size = CGSize.zero
        override func layoutSubviews() {
            super.layoutSubviews()
            guard bounds.size != size, bounds.width > 0 else { return }
            size = bounds.size
            resized?()
        }
        /// PDFKit keeps the scroll view to itself; it is the one view inside that scrolls.
        var scroll: UIScrollView? { subviews.lazy.compactMap { $0 as? UIScrollView }.first }
    }

    /// iOS audit: the two leaves follow each other, but only a finger on the printed leaf moves the
    /// translation. PDFKit also reports pages it turned to by itself (its first layout, the place it was
    /// asked to show), and two pages fit in this narrow leaf: answering those ran a paper just opened
    /// to its last page.
    @MainActor
    final class Coordinator: NSObject {
        private weak var view: LeafView?
        var moved: (Int, Double) -> Void
        var placed: ((Int, Double) -> Void)?
        var under: CGFloat = 0 { didSet { if under != oldValue { again() } } }
        /// What the leaf was last asked to show, or where the reader put it.
        private var shown: (page: Int, fraction: Double)?
        private var watching: NSKeyValueObservation?
        private var lastTouched = -Double.infinity
        /// Whether a finger moves the leaf (or it glides on after one); tests say so themselves.
        var byReader: (UIScrollView) -> Bool = { $0.isTracking || $0.isDragging || $0.isDecelerating || $0.isZooming }

        init(moved: @escaping (Int, Double) -> Void) { self.moved = moved }

        func attach(_ view: LeafView) {
            self.view = view
            view.resized = { [weak self] in
                // After PDFKit has scaled the pages to the new width.
                DispatchQueue.main.async { self?.again() }
            }
        }

        func detach() {
            watching = nil
            view?.resized = nil
        }

        /// The reader is moving the leaf, or was a moment ago: what the translation then reports is its answer to that.
        private var held: Bool {
            guard let scroll = view?.scroll else { return false }
            return byReader(scroll) || ProcessInfo.processInfo.systemUptime - lastTouched < 0.4
        }

        func show(_ page: Int, fraction: Double) {
            if let shown, shown.page == page, abs(shown.fraction - fraction) < 0.015 { return }
            shown = (page, fraction)
            if !held { place() }
        }

        private func again() { if !held { place() } }

        private func place() {
            guard let shown, let view, view.bounds.width > 0, let doc = view.document, shown.page >= 1, let page = doc.page(at: min(shown.page, doc.pageCount) - 1) else { return }
            watch()
            let box = page.bounds(for: view.displayBox)
            // PDF space runs up from the bottom: the place is fraction of the page down from its top.
            let spot = CGPoint(x: box.minX, y: box.maxY - CGFloat(shown.fraction) * box.height)
            view.go(to: PDFDestination(page: page, at: spot))
            // PDFKit puts it at the top of the view or thereabouts; it belongs just under the bars.
            if let scroll = view.scroll {
                view.layoutIfNeeded()
                let off = view.convert(spot, from: page).y - line
                let lowest = -scroll.adjustedContentInset.top, highest = max(lowest, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
                scroll.contentOffset.y = min(highest, max(lowest, scroll.contentOffset.y + off))
            }
            if let placed, let at = top { placed(at.page, at.fraction) }
        }

        /// The bars' lower edge in this view.
        private var line: CGFloat {
            guard let view else { return 0 }
            return max(0, under - view.convert(CGPoint.zero, to: nil).y)
        }

        /// The page under the bars, and how far down it is.
        var top: (page: Int, fraction: Double)? {
            guard let view, let doc = view.document else { return nil }
            let point = CGPoint(x: view.bounds.midX, y: line + 1)
            guard let page = view.page(for: point, nearest: true) else { return nil }
            let box = page.bounds(for: view.displayBox)
            guard box.height > 0 else { return nil }
            let fraction = Double((box.maxY - view.convert(point, to: page).y) / box.height)
            return (doc.index(for: page) + 1, min(1, max(0, fraction)))
        }

        private func watch() {
            guard watching == nil, let scroll = view?.scroll else { return }
            watching = scroll.observe(\.contentOffset) { [weak self] scroll, _ in
                MainActor.assumeIsolated { self?.scrolled(scroll) }
            }
        }

        private func scrolled(_ scroll: UIScrollView) {
            guard byReader(scroll) else { return }
            lastTouched = ProcessInfo.processInfo.systemUptime
            guard let at = top else { return }
            if let shown, shown.page == at.page, abs(shown.fraction - at.fraction) < 0.01 { return }
            shown = at
            moved(at.page, at.fraction)
        }
    }
}
