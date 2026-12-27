// DuoLeaf 0.2: a figure or a table of the paper, looked at from anywhere in it — cut from the page as it is printed
// (drawn from the PDF, sharp when it is pinched open), with its caption in both languages. In the card of a
// paragraph that speaks of it, or from the contents; the page above stays where it is and can be read on.
import PDFKit
import SwiftUI

/// One figure or table (src/web/figureIndex.ts).
struct FigureEntry: Equatable, Identifiable {
    /// "figure-2", "table-1".
    let key: String
    let isTable: Bool
    let number: String
    let page: Int
    let caption: String
    let translation: String?
    /// What is shown, in PDF space.
    let box: CGRect
    let fraction: Double
    var id: String { key }

    /// As papers name them; the same in every language of the app.
    var label: String { isTable ? "Table \(number)" : "Fig. \(number)" }

    static func from(_ items: Any?) -> [FigureEntry] {
        (items as? [[String: Any]] ?? []).compactMap { m in
            guard let key = m["key"] as? String, let number = m["number"] as? String, let page = m["page"] as? Int, page > 0,
                  let box = TappedBlock.rects([m["box"]].compactMap { $0 }).first, box.width > 1, box.height > 1 else { return nil }
            let text = (m["translation"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return FigureEntry(key: key, isTable: m["kind"] as? String == "table", number: number, page: page, caption: m["caption"] as? String ?? "",
                               translation: text?.isEmpty == false ? text : nil, box: box, fraction: m["fraction"] as? Double ?? 0)
        }
    }
}

/// A part of a page, drawn as large as asked, off the main thread and one at a time.
final class FigurePictures: @unchecked Sendable {
    private let url: URL
    private let queue = DispatchQueue(label: "duoleaf.figures", qos: .userInitiated)
    private let memory = NSCache<NSString, UIImage>()
    private lazy var document = PDFDocument(url: url)

    init(url: URL) {
        self.url = url
        memory.totalCostLimit = 60 << 20
    }

    func image(_ figure: FigureEntry, width: CGFloat) async -> UIImage? {
        let key = "\(figure.key)@\(Int(width))" as NSString
        if let image = memory.object(forKey: key) { return image }
        return await withCheckedContinuation { done in
            queue.async { [self] in
                let image = document?.page(at: figure.page - 1).flatMap { Self.draw($0, figure.box, width: width) }
                if let image { memory.setObject(image, forKey: key, cost: Int(image.size.width * image.size.height * 4)) }
                done.resume(returning: image)
            }
        }
    }

    /// `box` of a page, `width` pixels wide (less for a very long one: 16 megapixels at most).
    static func draw(_ page: PDFPage, _ box: CGRect, width: CGFloat) -> UIImage? {
        // As the page is shown: turned, its crop box at the origin.
        let part = box.applying(page.transform(for: .cropBox)).standardized
        guard part.width > 1, part.height > 1, width > 1 else { return nil }
        let k = min(width / part.width, (16_000_000 / (part.width * part.height)).squareRoot())
        let size = CGSize(width: (part.width * k).rounded(), height: (part.height * k).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { c in
            let context = c.cgContext
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(CGRect(origin: .zero, size: size))
            context.translateBy(x: 0, y: size.height)
            context.scaleBy(x: k, y: -k)
            context.translateBy(x: -part.minX, y: -part.minY)
            context.interpolationQuality = .high
            page.draw(with: .cropBox, to: context)
        }
    }
}

/// The picture, to pinch open and move about; a double tap opens and closes it.
private struct ZoomPicture: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> Zoom { Zoom() }
    func updateUIView(_ view: Zoom, context: Context) { view.show(image) }

    final class Zoom: UIScrollView, UIScrollViewDelegate {
        private let picture = UIImageView()
        private var fitted = CGSize.zero

        init() {
            super.init(frame: .zero)
            delegate = self
            maximumZoomScale = 8
            showsVerticalScrollIndicator = false
            showsHorizontalScrollIndicator = false
            contentInsetAdjustmentBehavior = .never
            picture.contentMode = .scaleAspectFit
            picture.isAccessibilityElement = true
            picture.accessibilityIdentifier = "figurePicture"
            addSubview(picture)
            let twice = UITapGestureRecognizer(target: self, action: #selector(tapped))
            twice.numberOfTapsRequired = 2
            addGestureRecognizer(twice)
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        func show(_ image: UIImage) {
            guard picture.image !== image else { return }
            picture.image = image
            fitted = .zero
            setNeedsLayout()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            guard let image = picture.image, bounds.width > 0, bounds.height > 0 else { return }
            if fitted != bounds.size {
                fitted = bounds.size
                zoomScale = 1
                let k = min(bounds.width / image.size.width, bounds.height / image.size.height)
                picture.frame = CGRect(x: 0, y: 0, width: image.size.width * k, height: image.size.height * k)
                contentSize = picture.frame.size
            }
            center()
        }

        private func center() {
            contentInset = UIEdgeInsets(top: max(0, (bounds.height - contentSize.height) / 2), left: max(0, (bounds.width - contentSize.width) / 2), bottom: 0, right: 0)
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }
        func scrollViewDidZoom(_ scrollView: UIScrollView) { center() }

        @objc private func tapped(_ g: UITapGestureRecognizer) {
            if zoomScale > 1.01 { return setZoomScale(1, animated: true) }
            let at = g.location(in: picture), size = CGSize(width: bounds.width / 3, height: bounds.height / 3)
            zoom(to: CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }
}

/// The figure and its caption; `back` where it lies in a paragraph's card.
struct FigurePeek: View {
    let figure: FigureEntry
    let pictures: FigurePictures
    var back: (() -> Void)?
    let close: () -> Void
    /// To its page.
    let go: (FigureEntry) -> Void
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?
    @State private var asked = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 2) {
                if let back {
                    Button(action: back) { icon("chevron.backward") }.accessibilityLabel(Text("返回段落")).accessibilityIdentifier("figureBack")
                }
                Text(verbatim: figure.label).font(.subheadline.weight(.semibold)).lineLimit(1).padding(.leading, back == nil ? 14 : 0)
                Spacer(minLength: 8)
                Button { go(figure) } label: { Text("到第 \(figure.page) 页").font(.subheadline.weight(.semibold)).lineLimit(1).fixedSize() }
                    .buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small).tint(.accentColor)
                    .accessibilityIdentifier("figureGo")
                Button(action: close) { icon("xmark") }.accessibilityLabel(Text("关闭"))
            }
            .foregroundStyle(.primary)
            .padding(.horizontal, 6)
            .padding(.top, 14)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            GeometryReader { g in
                Group {
                    if let image { ZoomPicture(image: image) }
                    else if asked { Text("没能画出这张图表").foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity) }
                    else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
                }
                .task(id: figure.key) {
                    // Three times what the screen shows, for looking closer.
                    image = await pictures.image(figure, width: max(300, g.size.width) * scale * 3)
                    asked = true
                }
            }
            // The paper is white under a figure, by night too: its colours mean something.
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5))
            .padding(.horizontal, 14)
            .layoutPriority(1)
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    if let text = figure.translation { Text(verbatim: text).font(.footnote) }
                    Text(verbatim: figure.caption).font(.system(.footnote, design: .serif)).foregroundStyle(figure.translation == nil ? Color.primary : Color.secondary)
                }
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 18)
                .padding(.vertical, 10)
            }
            .frame(maxHeight: 118)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("figurePeek")
    }

    private func icon(_ name: String) -> some View {
        Image(systemName: name).font(.body.weight(.medium)).foregroundStyle(Color.secondary).frame(width: 44, height: 44).contentShape(Rectangle())
    }
}

/// From the contents: a sheet of its own over the lower half.
struct FigurePeekSheet: View {
    let figure: FigureEntry
    let pictures: FigurePictures
    let go: (FigureEntry) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        FigurePeek(figure: figure, pictures: pictures, close: { dismiss() }) { figure in
            dismiss()
            go(figure)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .modifier(PageStaysLive())
        .modifier(PaperSheet())
    }
}

/// A sheet with a text to read is paper, not glass: the page's figures shone through the words.
struct PaperSheet: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) { content.presentationBackground(DuoleafTheme.sheet) } else { content }
    }
}

/// The page above stays bright and can be read on while the sheet is at half height (iOS 16.4+).
struct PageStaysLive: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationBackgroundInteraction(.enabled(upThrough: .medium))
        } else {
            content
        }
    }
}

/// The figures and tables of the paper, one under the other.
struct FigureList: View {
    let figures: [FigureEntry]
    let pictures: FigurePictures
    let show: (FigureEntry) -> Void

    var body: some View {
        List(figures) { figure in
            Button { show(figure) } label: { FigureRow(figure: figure, pictures: pictures) }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text("\(figure.label)，第 \(figure.page) 页"))
                .accessibilityAddTraits(.isButton)
        }
        .listStyle(.plain)
        .accessibilityIdentifier("figuresList")
    }
}

private struct FigureRow: View {
    let figure: FigureEntry
    let pictures: FigurePictures
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Group {
                if let image { Image(uiImage: image).resizable().aspectRatio(contentMode: .fit) } else { Color.clear }
            }
            .frame(width: 96, height: 72)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5))
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(verbatim: figure.label).font(.subheadline.weight(.semibold))
                    Spacer(minLength: 8)
                    Text(verbatim: "\(figure.page)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                }
                Text(verbatim: figure.translation ?? figure.caption).font(.footnote).foregroundStyle(.secondary).lineLimit(3).multilineTextAlignment(.leading)
            }
        }
        .contentShape(Rectangle())
        .task(id: figure.key) { image = await pictures.image(figure, width: 96 * scale) }
    }
}
