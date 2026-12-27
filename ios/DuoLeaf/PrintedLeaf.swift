// TRACE 6.0 (iOS M5c), DuoLeaf 0.2: the leading leaf of an open book — the paper as printed (PDFKit: vector, pinch
// to zoom, text to select). Its pages are as wide as the translated ones beside them, with the same gap between
// them and the same room over the first, so a line stands at the same height on both leaves. A paragraph tapped
// on the translation is marked here; by night the page is turned over as the translation is, its figures not.
import PDFKit
import SwiftUI

/// Where the translation tells the printed leaf its place, at every step of a scroll and past SwiftUI.
@MainActor
final class LeafLink {
    weak var leaf: OriginalPane.Coordinator?
}

/// The places of a paragraph on a printed page, in PDF space.
struct PrintedMark: Equatable {
    let page: Int
    let areas: [CGRect]
}

struct OriginalPane: UIViewRepresentable {
    let document: URL
    /// The page at the top of the translated view (1-based) and how far down it is (0–1, a little under 0 over its
    /// top): the printed leaf shows the same.
    let page: Int
    var fraction: Double = 0
    /// How far the bars reach over the window: the place above is just under them, on both leaves.
    var bars = BarInsets()
    /// Books-B: behind the page, as behind the translation.
    var paper = PaperTheme.original
    var marked: PrintedMark?
    /// By night: what keeps its own colours, by page.
    var figures: [Int: [CGRect]] = [:]
    var link: LeafLink?
    /// CI: the printed leaf has a new place.
    var placed: (() -> Void)?
    /// The reader scrolled the printed leaf: the page under the bars, and how far down it is.
    let moved: (Int, Double) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(moved: moved) }

    func makeUIView(context: Context) -> LeafView {
        let view = LeafView()
        view.accessibilityIdentifier = "originalPane"
        let c = context.coordinator
        c.attach(view)
        c.open(document, quiet: paper == .quiet)
        update(c, view)
        return view
    }

    func updateUIView(_ view: LeafView, context: Context) { update(context.coordinator, view) }

    private func update(_ c: Coordinator, _ view: LeafView) {
        view.backgroundColor = paper.deskColor
        view.overrideUserInterfaceStyle = paper == .quiet ? .dark : .light
        link?.leaf = c
        c.moved = moved
        c.placed = placed
        c.quiet = paper == .quiet
        c.under = bars.top.rounded() // as the translation is told
        c.below = bars.bottom.rounded()
        c.figures = figures
        c.marked = marked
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
    final class Coordinator: NSObject, PDFPageOverlayViewProvider {
        private weak var view: LeafView?
        var moved: (Int, Double) -> Void
        var placed: (() -> Void)?
        /// The bars' lower edge in the window, and the room the controls take at the foot.
        var under: CGFloat = 0 { didSet { if under != oldValue { again() } } }
        var below: CGFloat = 0
        var quiet = false { didSet { if quiet != oldValue { redraw() } } }
        var marked: PrintedMark? { didSet { if marked != oldValue { dress() } } }
        var figures: [Int: [CGRect]] = [:] { didSet { if figures != oldValue { dress() } } }
        /// What the leaf was last asked to show, or where the reader put it.
        private var shown: (page: Int, fraction: Double)?
        private var watching: NSKeyValueObservation?
        private var lastTouched = -Double.infinity
        /// The scale at which a page fills the leaf, as last set: another one now is the reader's own zoom.
        private var fitted: CGFloat?
        private let pages = LeafPages()
        private var overlays: [Int: LeafOverlay] = [:]
        /// Whether a finger moves the leaf (or it glides on after one); tests say so themselves.
        var byReader: (UIScrollView) -> Bool = { $0.isTracking || $0.isDragging || $0.isDecelerating || $0.isZooming }

        init(moved: @escaping (Int, Double) -> Void) { self.moved = moved }

        func attach(_ view: LeafView) {
            self.view = view
            view.displayMode = .singlePageContinuous
            view.displayDirection = .vertical
            view.displayBox = .cropBox
            view.autoScales = false
            view.pageShadowsEnabled = false
            view.displaysPageBreaks = true
            view.pageBreakMargins = UIEdgeInsets(top: 0, left: 0, bottom: SpreadLayout.pageGap, right: 0)
            view.pageOverlayViewProvider = self
            view.resized = { [weak self] in
                // After PDFKit has laid the pages out in the new size.
                DispatchQueue.main.async {
                    self?.fitted = nil
                    self?.again()
                }
            }
        }

        func open(_ url: URL, quiet: Bool) {
            guard let document = LeafDocument(url: url) else { return }
            document.delegate = pages // before the first page is made
            document.quiet = quiet
            self.quiet = quiet
            view?.document = document
        }

        func detach() {
            watching = nil
            view?.resized = nil
        }

        /// PDFKit keeps what it has drawn: the paper is laid in anew.
        private func redraw() {
            guard let view, let document = view.document as? LeafDocument, document.quiet != quiet else { return }
            view.document = nil
            overlays = [:]
            document.quiet = quiet
            view.document = document
            fitted = nil
            place()
        }

        // MARK: The place

        /// The reader is moving the leaf, or was a moment ago: what the translation then reports is its answer to that.
        private var held: Bool {
            guard let scroll = view?.scroll else { return false }
            return byReader(scroll) || ProcessInfo.processInfo.systemUptime - lastTouched < 0.4
        }

        func show(_ page: Int, fraction: Double) {
            if let shown, shown.page == page, abs(shown.fraction - fraction) < 0.0003 { return }
            shown = (page, fraction)
            if !held { place() }
        }

        private func again() { if !held { place() } }

        /// The page as wide as the leaf, and the gap between two pages as beside it.
        private func fit(_ page: PDFPage) {
            guard let view else { return }
            let scale = view.bounds.width / max(1, Self.size(page).width)
            if let fitted, abs(view.scaleFactor / fitted - 1) > 0.01 { return } // the reader's own
            if abs(view.scaleFactor / scale - 1) > 0.0002 || fitted == nil {
                view.maxScaleFactor = max(view.maxScaleFactor, scale * 6)
                view.minScaleFactor = scale
                view.maxScaleFactor = scale * 6
                view.scaleFactor = scale
                view.layoutIfNeeded()
            }
            fitted = scale
            // PDFKit may take the margin in points of the page or of the screen: what comes of it is what counts.
            if let doc = view.document, doc.pageCount > 1, let one = doc.page(at: 0), let two = doc.page(at: 1) {
                let gap = rect(two).minY - rect(one).maxY, margin = view.pageBreakMargins.bottom
                if gap > 0.5, abs(gap - SpreadLayout.pageGap) > 0.25 {
                    view.pageBreakMargins = UIEdgeInsets(top: 0, left: 0, bottom: margin * SpreadLayout.pageGap / gap, right: 0)
                    view.layoutIfNeeded()
                }
            }
        }

        private func place() {
            guard let shown, let view, view.bounds.width > 0, let doc = view.document, shown.page >= 1,
                  let page = doc.page(at: min(shown.page, doc.pageCount) - 1), let scroll = view.scroll else { return }
            watch()
            fit(page)
            // The same room at both ends as the translation has (reader.html #pages).
            scroll.contentInsetAdjustmentBehavior = .never
            let room = UIEdgeInsets(top: line + SpreadLayout.pageGap, left: 0, bottom: below, right: 0)
            if scroll.contentInset != room { scroll.contentInset = room }
            if !view.visiblePages.contains(page) {
                view.go(to: page)
                view.layoutIfNeeded()
            }
            let box = rect(page), off = box.minY + CGFloat(shown.fraction) * box.height - line
            let lowest = -scroll.contentInset.top, highest = max(lowest, scroll.contentSize.height + scroll.contentInset.bottom - scroll.bounds.height)
            let y = min(highest, max(lowest, scroll.contentOffset.y + off))
            if abs(y - scroll.contentOffset.y) > 0.1 { scroll.contentOffset.y = y }
            placed?()
        }

        /// The bars' lower edge in this view.
        private var line: CGFloat {
            guard let view else { return 0 }
            return max(0, under - view.convert(CGPoint.zero, to: nil).y)
        }

        /// A page's size as it is shown: turned, if the paper turns it.
        static func size(_ page: PDFPage) -> CGSize {
            let box = page.bounds(for: .cropBox).size
            return page.rotation % 180 == 0 ? box : CGSize(width: box.height, height: box.width)
        }

        /// Where a page is in the view.
        func rect(_ page: PDFPage) -> CGRect { view?.convert(page.bounds(for: .cropBox), from: page) ?? .zero }

        /// Where the pages in view are in the window, by number.
        var pagesInView: [Int: CGRect] {
            guard let view, let doc = view.document else { return [:] }
            return Dictionary(view.visiblePages.map { (doc.index(for: $0) + 1, view.convert(rect($0), to: nil)) }) { a, _ in a }
        }

        /// The page under the bars, and how far down it is (under 0: in the gap over it).
        var top: (page: Int, fraction: Double)? {
            guard let view, let doc = view.document, var page = view.page(for: CGPoint(x: view.bounds.midX, y: line + 1), nearest: true) else { return nil }
            var box = rect(page), index = doc.index(for: page)
            if line >= box.maxY, let next = doc.page(at: index + 1) { (page, index, box) = (next, index + 1, rect(next)) }
            guard box.height > 0 else { return nil }
            return (index + 1, Double(min(1, (line - box.minY) / box.height)))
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
            if let shown, shown.page == at.page, abs(shown.fraction - at.fraction) < 0.0005 { return }
            shown = at
            moved(at.page, at.fraction)
        }

        // MARK: Over the page

        func pdfView(_ view: PDFView, overlayViewFor page: PDFPage) -> UIView? {
            guard let index = view.document?.index(for: page) else { return nil }
            let overlay = overlays[index + 1] ?? LeafOverlay(page: page)
            overlays[index + 1] = overlay
            dress(overlay, index + 1)
            return overlay
        }

        func pdfView(_ pdfView: PDFView, willEndDisplayingOverlayView overlayView: UIView, for page: PDFPage) {
            for (n, overlay) in overlays where overlay === overlayView { overlays[n] = nil }
        }

        private func dress() { for (n, overlay) in overlays { dress(overlay, n) } }

        private func dress(_ overlay: LeafOverlay, _ page: Int) {
            overlay.figures = quiet ? figures[page] ?? [] : []
            overlay.marked = marked?.page == page ? marked?.areas ?? [] : []
        }

        /// Where the marks are in the window (tests, CI).
        var marksInView: [CGRect] { overlays.values.flatMap { overlay in overlay.marks.map { $0.convert($0.bounds, to: nil) } } }
    }
}

/// Makes every page one that can be turned over.
private final class LeafPages: NSObject, PDFDocumentDelegate {
    func classForPage() -> AnyClass { LeafPage.self }
}

final class LeafDocument: PDFDocument {
    /// Changed only while no view shows the paper: the pages read it as they are drawn, off the main thread.
    var quiet = false
}

/// A page that can be drawn as on the quiet paper: ink and paper turned over, the hues kept (reader.html's filter).
final class LeafPage: PDFPage {
    override func draw(with box: PDFDisplayBox, to context: CGContext) {
        guard (document as? LeafDocument)?.quiet == true else { return super.draw(with: box, to: context) }
        let all = context.boundingBoxOfClipPath
        func printed() {
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(all)
            context.saveGState()
            super.draw(with: box, to: context)
            context.restoreGState()
        }
        context.saveGState()
        printed()
        // The light of the page turned over, on its own hues.
        context.setBlendMode(.luminosity)
        context.beginTransparencyLayer(auxiliaryInfo: nil)
        printed()
        context.setBlendMode(.difference)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(all)
        context.endTransparencyLayer()
        // White to #181818, black to #e7e7e7.
        context.setBlendMode(.normal)
        context.setFillColor(gray: 0.5, alpha: 48.0 / 255)
        context.fill(all)
        context.restoreGState()
    }

    func drawPrinted(to context: CGContext) { super.draw(with: .cropBox, to: context) }
}

/// Over a printed page: its figures in their own colours by night, and the paragraph tapped on the translation.
final class LeafOverlay: UIView {
    private let page: PDFPage
    var figures: [CGRect] = [] { didSet { if figures != oldValue { rebuild() } } }
    var marked: [CGRect] = [] { didSet { if marked != oldValue { rebuild() } } }
    private var pictures: [Picture] = []
    private(set) var marks: [UIView] = []

    init(page: PDFPage) {
        self.page = page
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        backgroundColor = .clear
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// PDF space (y up, before the page is turned) to this view.
    func place(_ r: CGRect) -> CGRect {
        let size = OriginalPane.Coordinator.size(page), k = bounds.width / max(1, size.width)
        let t = r.applying(page.transform(for: .cropBox))
        return CGRect(x: t.minX * k, y: (size.height - t.maxY) * k, width: t.width * k, height: t.height * k)
    }

    private func rebuild() {
        (pictures as [UIView] + marks).forEach { $0.removeFromSuperview() }
        pictures = figures.map { _ in Picture(page: page) }
        marks = marked.map { _ in UIView() }
        (pictures as [UIView] + marks).forEach(addSubview)
        marks.forEach { $0.accessibilityIdentifier = "printedMark" }
        setNeedsLayout()
        layoutIfNeeded()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        for (picture, box) in zip(pictures, figures) {
            picture.frame = place(box)
            picture.setNeedsDisplay()
        }
        // Points of the screen, whatever the page is scaled by.
        let point = window == nil ? 1 : bounds.width / max(1, convert(bounds, to: nil).width)
        let accent = (UIColor(named: "AccentColor") ?? tintColor ?? .systemBlue).resolvedColor(with: traitCollection)
        for (mark, box) in zip(marks, marked) {
            mark.frame = place(box).insetBy(dx: -5 * point, dy: -4 * point)
            mark.layer.cornerRadius = 6 * point
            mark.layer.cornerCurve = .continuous
            mark.layer.borderWidth = 2 * point
            mark.layer.borderColor = accent.cgColor
            mark.backgroundColor = accent.withAlphaComponent(0.1)
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        setNeedsLayout()
    }

    /// A part of the page as printed.
    private final class Picture: UIView {
        let page: PDFPage
        init(page: PDFPage) {
            self.page = page
            super.init(frame: .zero)
            isOpaque = true
            contentMode = .redraw
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override func draw(_ rect: CGRect) {
            guard let context = UIGraphicsGetCurrentContext(), let whole = superview?.bounds.width else { return }
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(bounds)
            let size = OriginalPane.Coordinator.size(page), k = whole / max(1, size.width)
            context.translateBy(x: -frame.minX, y: -frame.minY)
            context.scaleBy(x: k, y: -k)
            context.translateBy(x: 0, y: -size.height)
            if let page = page as? LeafPage { page.drawPrinted(to: context) } else { page.draw(with: .cropBox, to: context) }
        }
    }
}
