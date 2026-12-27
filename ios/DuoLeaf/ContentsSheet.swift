// TRACE 6.0 (Books-C): the paper's contents and its pages, to go straight to
// one of them. The PDF's own outline when it has one; else the headings the
// structure pipeline found (most preprints and journal files have no outline).
import PDFKit
import SwiftUI

/// One line of the contents: a section, where it starts, how deep it sits.
struct ContentsEntry: Equatable, Identifiable {
    let id: Int
    let title: String
    let page: Int
    /// Down the page, 0 (top) – 1.
    let fraction: Double
    let level: Int
    /// 0.2: once its page is translated.
    var translation: String? = nil

    /// From the reader page's `contents` message.
    static func from(_ items: [[String: Any]]) -> [ContentsEntry] {
        items.enumerated().compactMap { i, m in
            guard let title = m["title"] as? String, !title.isEmpty, let page = m["page"] as? Int, page > 0 else { return nil }
            return ContentsEntry(id: i, title: title, page: page, fraction: min(1, max(0, m["fraction"] as? Double ?? 0)), level: max(0, m["level"] as? Int ?? 0), translation: m["translation"] as? String)
        }
    }

    /// The PDF's own outline, three levels deep; empty when it has none that points into the paper.
    static func outline(of document: PDFDocument) -> [ContentsEntry] {
        var found: [ContentsEntry] = []
        func walk(_ node: PDFOutline, _ level: Int) {
            guard level < 3 else { return }
            for i in 0..<node.numberOfChildren {
                guard found.count < 400, let child = node.child(at: i) else { return }
                let title = (child.label ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let destination = child.destination ?? (child.action as? PDFActionGoTo)?.destination
                if !title.isEmpty, let destination, let page = destination.page {
                    let index = document.index(for: page)
                    if index != NSNotFound {
                        let box = page.bounds(for: .cropBox), y = destination.point.y
                        // A destination may leave its height open.
                        let known = y != kPDFDestinationUnspecifiedValue && box.height > 0
                        found.append(ContentsEntry(id: found.count, title: title, page: index + 1,
                                                   fraction: known ? min(1, max(0, Double((box.maxY - y) / box.height))) : 0, level: level))
                    }
                }
                walk(child, level + 1)
            }
        }
        if let root = document.outlineRoot { walk(root, 0) }
        return found
    }

    /// The outline with its titles as they are read and their translations (the reader page's `outline` message, in the same order).
    static func outline(_ entries: [ContentsEntry], told items: [[String: Any]]) -> [ContentsEntry] {
        guard items.count == entries.count else { return entries }
        return zip(entries, items).map { e, m in
            ContentsEntry(id: e.id, title: m["title"] as? String ?? e.title, page: e.page, fraction: e.fraction, level: e.level, translation: m["translation"] as? String)
        }
    }

    /// The section a page is in: the one that opens in its upper half, else the one that runs on from the pages before.
    static func current(in entries: [ContentsEntry], page: Int) -> Int? {
        let opens = entries.first { $0.page == page }
        if let opens, opens.fraction < 0.5 { return opens.id }
        return (entries.last { $0.page < page } ?? opens)?.id
    }
}

/// The page the reader jumped from, offered again until they have read on elsewhere.
struct JumpBack: Equatable {
    let page: Int
    let target: Int

    /// A jump of two pages or more leaves a way back; hopping on from there keeps the first one.
    static func after(from page: Int, to target: Int, existing: JumpBack?) -> JumpBack? {
        if let existing {
            return target == existing.page ? nil : JumpBack(page: existing.page, target: target)
        }
        return abs(target - page) >= 2 ? JumpBack(page: page, target: target) : nil
    }

    /// Back at the page, or more than three pages on from where the jump landed: no longer offered.
    func stands(at current: Int) -> Bool { current != page && abs(current - target) <= 3 }
}

/// Small pictures of the pages, drawn one at a time off the main thread and kept while there is room.
final class PagePictures: @unchecked Sendable {
    private let url: URL
    private let queue = DispatchQueue(label: "duoleaf.pages", qos: .userInitiated)
    private let memory = NSCache<NSNumber, UIImage>()
    private lazy var document = PDFDocument(url: url)

    init(url: URL) {
        self.url = url
        memory.countLimit = 90
    }

    func cached(_ page: Int) -> UIImage? { memory.object(forKey: page as NSNumber) }

    /// Page `page` (1-based), about `width` pixels wide.
    func image(_ page: Int, width: CGFloat) async -> UIImage? {
        if let image = cached(page) { return image }
        return await withCheckedContinuation { done in
            queue.async { [self] in
                guard let p = document?.page(at: page - 1) else { return done.resume(returning: nil) }
                let box = p.bounds(for: .cropBox)
                guard box.width > 0 else { return done.resume(returning: nil) }
                let turned = p.rotation % 180 != 0
                let ratio = turned ? box.width / box.height : box.height / box.width
                let image = p.thumbnail(of: CGSize(width: width, height: width * ratio), for: .cropBox)
                memory.setObject(image, forKey: page as NSNumber)
                done.resume(returning: image)
            }
        }
    }

    func outline() async -> [ContentsEntry] {
        await withCheckedContinuation { done in
            queue.async { [self] in done.resume(returning: document.map { ContentsEntry.outline(of: $0) } ?? []) }
        }
    }
}

struct ContentsSheet: View {
    let document: URL
    let pages: Int
    let page: Int
    /// What the reader page tells: the headings (used when the PDF has no outline), the outline's translations, the figures.
    @ObservedObject var state: ReaderState
    let translated: Set<Int>
    let figurePictures: FigurePictures
    /// The PDF's own outline was found: its translations are asked for.
    let outlined: ([ContentsEntry]) -> Void
    let go: (_ page: Int, _ fraction: Double) -> Void
    let show: (FigureEntry) -> Void
    private var headings: [ContentsEntry] { state.contents ?? [] }
    private var headingsReady: Bool { state.contents != nil }

    enum Tab: Hashable, Identifiable {
        case contents, figures, pages
        var id: Self { self }
    }
    @State private var tab: Tab
    @State private var outline: [ContentsEntry]?
    @State private var pictures: PagePictures
    @Environment(\.dismiss) private var dismiss
    /// On iPad. (Within a sheet the size class is a phone's.)
    let wide: Bool

    init(document: URL, pages: Int, page: Int, state: ReaderState, translated: Set<Int>, figurePictures: FigurePictures, tab: Tab = .contents, wide: Bool = false,
         outlined: @escaping ([ContentsEntry]) -> Void, go: @escaping (Int, Double) -> Void, show: @escaping (FigureEntry) -> Void) {
        self.document = document
        self.pages = pages
        self.page = page
        self.state = state
        self.translated = translated
        self.figurePictures = figurePictures
        self.outlined = outlined
        self.go = go
        self.show = show
        self.wide = wide
        _tab = State(initialValue: tab)
        _pictures = State(initialValue: PagePictures(url: document))
    }

    /// One bookmark (a cover, "Page 1") says less than the headings do.
    static func entries(outline: [ContentsEntry], headings: [ContentsEntry]) -> [ContentsEntry] {
        outline.count >= 2 || headings.isEmpty ? outline : headings
    }

    private var entries: [ContentsEntry] { Self.entries(outline: ContentsEntry.outline(outline ?? [], told: state.outline), headings: headings) }

    var body: some View {
        NavigationStack {
            Group {
                switch tab {
                case .contents: contents
                case .figures: FigureList(figures: state.paperFigures, pictures: figurePictures) { figure in
                    show(figure)
                    dismiss()
                }
                case .pages: grid
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Picker(selection: $tab) {
                        Text("目录").tag(Tab.contents)
                        if !state.paperFigures.isEmpty { Text("图表").tag(Tab.figures) }
                        Text("页面").tag(Tab.pages)
                    } label: { Text("目录") }
                        .pickerStyle(.segmented)
                        .frame(maxWidth: state.paperFigures.isEmpty ? 220 : 250)
                        .accessibilityIdentifier("contentsTabs")
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel(Text("关闭"))
                }
            }
        }
        .presentationDetents(wide ? [.large] : [.medium, .large]) // on iPad .medium is a low box in the middle
        .presentationDragIndicator(.visible)
        .modifier(SolidSheet())
        .task {
            let found = await pictures.outline()
            outline = found
            if found.count >= 2 { outlined(found) }
        }
    }

    private func open(_ page: Int, _ fraction: Double) {
        go(page, fraction)
        dismiss()
    }

    @ViewBuilder private var contents: some View {
        if entries.isEmpty {
            VStack(spacing: 10) {
                if outline == nil || !headingsReady {
                    ProgressView()
                    Text("正在读取目录…").foregroundStyle(.secondary)
                } else {
                    Image(systemName: "list.bullet").font(.largeTitle).foregroundStyle(.tertiary)
                    Text("这篇论文没有可用的目录").foregroundStyle(.secondary)
                    Button("查看页面") { tab = .pages }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            let current = ContentsEntry.current(in: entries, page: page)
            ScrollViewReader { proxy in
                List(entries) { entry in
                    Button { open(entry.page, entry.fraction) } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: entry.translation ?? entry.title)
                                    .font(entry.level == 0 ? .body.weight(.semibold) : .subheadline)
                                    .foregroundStyle(entry.id == current ? Color.accentColor : Color.primary)
                                if entry.translation != nil, entry.translation != entry.title {
                                    Text(verbatim: entry.title).font(entry.level == 0 ? .footnote : .caption).foregroundStyle(.secondary)
                                }
                            }
                            .multilineTextAlignment(.leading)
                            .padding(.leading, CGFloat(min(entry.level, 2)) * 18)
                            Spacer(minLength: 8)
                            if translated.contains(entry.page) { TranslatedDot() }
                            Text(verbatim: "\(entry.page)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text("\(entry.translation ?? entry.title)，第 \(entry.page) 页"))
                    .accessibilityAddTraits(entry.id == current ? [.isButton, .isSelected] : .isButton)
                }
                .listStyle(.plain)
                .accessibilityIdentifier("contentsList")
                .onAppear { if let current { proxy.scrollTo(current, anchor: .center) } }
            }
        }
    }

    private var grid: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16), count: wide ? 5 : 3), spacing: 18) {
                    ForEach(1...max(pages, 1), id: \.self) { n in
                        Button { open(n, 0) } label: { PageCell(pictures: pictures, page: n, current: n == page, translated: translated.contains(n)) }
                            .buttonStyle(.plain)
                            .id(n)
                    }
                }
                .padding(18)
            }
            .accessibilityIdentifier("pagesGrid")
            .onAppear { proxy.scrollTo(page, anchor: .center) }
        }
    }
}

/// A list to read, not a control: the paper does not show through it, and its lines end at the bar.
private struct SolidSheet: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.presentationBackground(Color(uiColor: .systemBackground)).scrollEdgeEffectStyle(.hard, for: .top)
        } else if #available(iOS 16.4, *) {
            content.presentationBackground(Color(uiColor: .systemBackground))
        } else {
            content
        }
    }
}

private struct TranslatedDot: View {
    var body: some View { Circle().fill(DuoleafTheme.done).frame(width: 6, height: 6).accessibilityHidden(true) }
}

private struct PageCell: View {
    let pictures: PagePictures
    let page: Int
    let current: Bool
    let translated: Bool
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?

    var body: some View {
        VStack(spacing: 6) {
            Group {
                if let image { Image(uiImage: image).resizable().aspectRatio(contentMode: .fit) }
                else { Color.white.aspectRatio(1 / 1.38, contentMode: .fit) }
            }
            .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 3, style: .continuous)
                .stroke(current ? DuoleafTheme.accentShape : Color.primary.opacity(0.12), lineWidth: current ? 2 : 0.5))
            .shadow(color: .black.opacity(0.10), radius: 3, y: 1)
            HStack(spacing: 5) {
                Text(verbatim: "\(page)").font(.caption.monospacedDigit()).foregroundStyle(current ? Color.accentColor : Color.secondary)
                if translated { TranslatedDot() }
            }
        }
        .contentShape(Rectangle())
        .task(id: page) {
            image = pictures.cached(page)
            if image == nil { image = await pictures.image(page, width: 130 * scale) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(translated ? Text("第 \(page) 页，已译") : Text("第 \(page) 页"))
        .accessibilityAddTraits(current ? [.isButton, .isSelected] : .isButton)
    }
}
