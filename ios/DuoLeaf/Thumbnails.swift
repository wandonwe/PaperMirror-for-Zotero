// TRACE 6.0 (iOS M4d): first-page thumbnails for the library, drawn once by
// PDFKit off the main thread and kept in Caches/Thumbnails (rebuildable).
import PDFKit
import SwiftUI

final class Thumbnails: @unchecked Sendable {
    static let shared = Thumbnails()
    private let memory = NSCache<NSString, UIImage>()
    private let folder: URL
    /// The keys put into `memory`, to let one paper's images go and not all (NSCache does not list its own).
    private var keys: Set<String> = []
    private let lock = NSLock()

    /// `folder` is for tests.
    init(folder: URL? = nil) {
        self.folder = folder ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Thumbnails", isDirectory: true)
        try? FileManager.default.createDirectory(at: self.folder, withIntermediateDirectories: true)
    }

    /// Books-A: one image per paper and pixel width (a 44 pt list row and a 200 pt shelf cover are not the same image).
    private static func key(_ url: URL, _ pixels: Int) -> String { "\(url.lastPathComponent)@\(pixels)" }
    private func file(_ key: String) -> URL { folder.appendingPathComponent(key + ".png") }
    private static func pixels(_ width: CGFloat, _ scale: CGFloat) -> Int { Int((width * scale / 32).rounded(.up)) * 32 }

    func cached(_ url: URL, width: CGFloat, scale: CGFloat) -> UIImage? { memory.object(forKey: Self.key(url, Self.pixels(width, scale)) as NSString) }

    /// The first page, about `width` points wide, at `scale` pixels per point (the view's display scale; M5a: not UIScreen.main).
    func image(for url: URL, width: CGFloat, scale: CGFloat) async -> UIImage? {
        let pixels = Self.pixels(width, scale), key = Self.key(url, pixels)
        if let image = memory.object(forKey: key as NSString) { return image }
        let disk = file(key)
        let image: UIImage? = await Task.detached(priority: .utility) {
            if let data = try? Data(contentsOf: disk), let image = UIImage(data: data, scale: scale) { return image }
            guard let page = PDFDocument(url: url)?.page(at: 0) else { return nil }
            let bounds = page.bounds(for: .cropBox)
            guard bounds.width > 0 else { return nil }
            let size = CGSize(width: CGFloat(pixels), height: CGFloat(pixels) * bounds.height / bounds.width)
            // drawn at one pixel per point: the size is already in pixels
            let drawn = page.thumbnail(of: size, for: .cropBox)
            let image = drawn.cgImage.map { UIImage(cgImage: $0, scale: scale, orientation: .up) } ?? drawn
            if let png = image.pngData() { try? png.write(to: disk) }
            return image
        }.value
        if let image {
            memory.setObject(image, forKey: key as NSString)
            lock.withLock { _ = keys.insert(key) }
        }
        return image
    }

    func forget(_ url: URL) {
        // With the "@": "a.pdf" is not the beginning of "a.pdf copy.pdf".
        let prefix = url.lastPathComponent + "@"
        let gone = lock.withLock { () -> [String] in
            let gone = keys.filter { $0.hasPrefix(prefix) }
            keys.subtract(gone)
            return Array(gone)
        }
        for key in gone { memory.removeObject(forKey: key as NSString) }
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where name.hasPrefix(prefix) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }
}

/// Books-A: a paper's first page as Books shows a book — at the page's own proportions (no grey margins),
/// with a binding crease on the left, a hairline edge, a near and a far shadow, and small paper corners.
/// With `width` it has that size; without, it fills the width it is given.
struct BookCoverView: View {
    let url: URL
    var width: CGFloat?
    /// The pixels to load when the cover fills its width.
    var loadWidth: CGFloat = 210
    var corner: CGFloat = 4
    /// The tallest cover (height / width): a longer page is cut at its foot.
    var tallest: CGFloat = 1.48
    @Environment(\.displayScale) private var displayScale
    @State private var image: UIImage?

    /// Height / width of the first page: A4-ish until it is loaded, kept between a slide and a tall page.
    static func aspect(of image: UIImage?) -> CGFloat {
        guard let image, image.size.width > 0 else { return 1.38 }
        return min(1.48, max(0.70, image.size.height / image.size.width))
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: corner, style: .continuous) }

    var body: some View {
        let page = Self.aspect(of: image), aspect = min(page, tallest)
        Color.clear
            .aspectRatio(1 / aspect, contentMode: .fit)
            .overlay(alignment: .top) { sheet.aspectRatio(1 / page, contentMode: .fill) }
            .overlay(DuoleafTheme.coverShade)
            .frame(width: width, height: width.map { $0 * aspect })
            .clipShape(shape)
            .overlay(alignment: .leading) {
                // the binding: a fold of light, a crease, light again
                LinearGradient(stops: [.init(color: .white.opacity(0.45), location: 0), .init(color: .black.opacity(0.14), location: 0.45),
                                       .init(color: .white.opacity(0.18), location: 0.75), .init(color: .clear, location: 1)],
                               startPoint: .leading, endPoint: .trailing)
                    .frame(width: 3.5)
                    .clipShape(shape)
            }
            .overlay(shape.strokeBorder(DuoleafTheme.coverStroke, lineWidth: 0.5))
            .shadow(color: .black.opacity(0.10), radius: 2, y: 1)
            .shadow(color: .black.opacity(0.10), radius: 10, y: 5)
            .task(id: url) {
                let w = width ?? loadWidth
                if let cached = Thumbnails.shared.cached(url, width: w, scale: displayScale) {
                    image = cached
                } else {
                    image = await Thumbnails.shared.image(for: url, width: w, scale: displayScale)
                }
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder private var sheet: some View {
        if let image {
            Image(uiImage: image).resizable()
        } else {
            ZStack {
                Color.white
                Image(systemName: "doc.text").font(.title2).foregroundStyle(.tertiary)
            }
        }
    }
}
