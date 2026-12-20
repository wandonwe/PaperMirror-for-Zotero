// TRACE 6.0 (iOS M4d): first-page thumbnails for the library, drawn once by
// PDFKit off the main thread and kept in Caches/Thumbnails (rebuildable).
import PDFKit
import SwiftUI

final class Thumbnails: @unchecked Sendable {
    static let shared = Thumbnails()
    private let memory = NSCache<NSString, UIImage>()
    private let folder: URL

    init() {
        folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Thumbnails", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    private func file(for url: URL) -> URL { folder.appendingPathComponent(url.lastPathComponent + ".png") }

    func cached(_ url: URL) -> UIImage? { memory.object(forKey: url.lastPathComponent as NSString) }

    /// The first page, about `width` points wide, at `scale` pixels per point (the view's display scale; M5a: not UIScreen.main).
    func image(for url: URL, width: CGFloat, scale: CGFloat) async -> UIImage? {
        if let image = cached(url) { return image }
        let disk = file(for: url)
        let image: UIImage? = await Task.detached(priority: .utility) {
            if let data = try? Data(contentsOf: disk), let image = UIImage(data: data) { return image }
            guard let page = PDFDocument(url: url)?.page(at: 0) else { return nil }
            let bounds = page.bounds(for: .cropBox)
            guard bounds.width > 0 else { return nil }
            let size = CGSize(width: width * scale, height: width * scale * bounds.height / bounds.width)
            let image = page.thumbnail(of: size, for: .cropBox)
            if let png = image.pngData() { try? png.write(to: disk) }
            return image
        }.value
        if let image { memory.setObject(image, forKey: url.lastPathComponent as NSString) }
        return image
    }

    func forget(_ url: URL) {
        memory.removeObject(forKey: url.lastPathComponent as NSString)
        try? FileManager.default.removeItem(at: file(for: url))
    }
}

/// A paper's first page as a small sheet of paper.
struct PaperThumbnail: View {
    let url: URL
    var width: CGFloat = 64
    @Environment(\.displayScale) private var displayScale
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Color(uiColor: .secondarySystemBackground))
            if let image {
                // M5a: the whole first page, not cropped.
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Image(systemName: "doc.text").font(.title2).foregroundStyle(.tertiary)
            }
        }
        .frame(width: width, height: width * 1.3)
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(Color.primary.opacity(0.1), lineWidth: 0.5))
        .shadow(color: .black.opacity(0.08), radius: 3, y: 1)
        .task(id: url) {
            if let cached = Thumbnails.shared.cached(url) { image = cached } else { image = await Thumbnails.shared.image(for: url, width: width, scale: displayScale) }
        }
        .accessibilityHidden(true)
    }
}
