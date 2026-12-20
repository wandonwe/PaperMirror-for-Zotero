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
    /// The page in view (1-based), shared with the translated pages.
    let page: Int
    /// The reader turned the printed leaf to a page.
    let turned: (Int) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(turned: turned) }

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.autoScales = true
        view.backgroundColor = .secondarySystemBackground
        view.document = PDFDocument(url: document)
        view.accessibilityIdentifier = "originalPane"
        context.coordinator.view = view
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.changed), name: .PDFViewPageChanged, object: view)
        DispatchQueue.main.async { context.coordinator.show(page) }
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {
        context.coordinator.turned = turned
        context.coordinator.show(page)
    }

    static func dismantleUIView(_ view: PDFView, coordinator: Coordinator) {
        NotificationCenter.default.removeObserver(coordinator)
    }

    final class Coordinator: NSObject {
        weak var view: PDFView?
        var turned: (Int) -> Void
        /// The page last shown because the translation moved (not reported back as the reader's turn).
        private var following: Int?
        init(turned: @escaping (Int) -> Void) { self.turned = turned }

        var current: Int? {
            guard let view, let doc = view.document, let page = view.currentPage else { return nil }
            return doc.index(for: page) + 1
        }

        func show(_ page: Int) {
            guard let view, let doc = view.document, page >= 1, page <= doc.pageCount, current != page, let target = doc.page(at: page - 1) else { return }
            following = page
            view.go(to: target)
        }

        @objc func changed() {
            guard let page = current else { return }
            if following == page { following = nil; return }
            turned(page)
        }
    }
}
