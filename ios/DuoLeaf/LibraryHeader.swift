// iOS library: what to list — all papers, those being read, the unread, the favourites — with the order and the layout beside it.
import SwiftUI

/// Books-A: covers (grid) or rows with whole titles (list).
enum LibraryLayout: String {
    case grid, list
}

/// M5e: how the library is ordered.
enum LibrarySort: String, CaseIterable {
    case recent, title

    /// The papers in this order (they come most recently read first).
    func order(_ papers: [URL], title: (URL) -> String) -> [URL] {
        switch self {
        case .recent: return papers
        case .title: return papers.sorted { title($0).localizedStandardCompare(title($1)) == .orderedAscending }
        }
    }
}

/// What the library lists.
enum LibraryColumn: String, CaseIterable {
    case all, reading, unread, starred

    var name: LocalizedStringKey {
        switch self {
        case .all: return "全部论文"
        case .reading: return "在读"
        case .unread: return "未读"
        case .starred: return "收藏"
        }
    }

    /// What is said when it holds nothing.
    var empty: LocalizedStringKey {
        switch self {
        case .all: return "没有找到论文"
        case .reading: return "没有在读的论文。"
        case .unread: return "没有未读的论文。"
        case .starred: return "还没有收藏。点论文旁的“…”，选“加入收藏”。"
        }
    }

    func holds(_ info: PaperInfo) -> Bool {
        switch self {
        case .all: return true
        case .reading: return info.opened != nil && !ReadingProgress(info).isFinished
        case .unread: return info.opened == nil
        case .starred: return info.starred
        }
    }
}

struct LibraryHeader: View {
    @Binding var column: LibraryColumn
    @Binding var sort: String
    @Binding var layout: String
    /// Very large type: rows only, so there is nothing to switch.
    let onlyList: Bool

    private var isGrid: Bool { LibraryLayout(rawValue: layout) == .grid }

    var body: some View {
        HStack(spacing: 4) {
            // Where the four do not fit (English, large type), they scroll under the two buttons.
            ScrollViewReader { place in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) { ForEach(LibraryColumn.allCases, id: \.self) { c in tab(c).id(c) } }
                }
                .onChange(of: column) { c in withAnimation(.snappy(duration: 0.2)) { place.scrollTo(c) } }
                .onAppear { place.scrollTo(column) }
                // Cut softly: there is more to the side.
                .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.92), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing))
            }
            // How the papers are shown, and in what order: one button, as in Files.
            Menu {
                if !onlyList {
                    Picker(selection: Binding(get: { layout }, set: { next in withAnimation(.snappy(duration: 0.25)) { layout = next } })) {
                        Label("封面", systemImage: "square.grid.2x2").tag(LibraryLayout.grid.rawValue)
                        Label("列表", systemImage: "list.bullet").tag(LibraryLayout.list.rawValue)
                    } label: { Text("显示方式") }
                        .pickerStyle(.inline)
                        .accessibilityIdentifier("libraryLayout")
                }
                Picker(selection: $sort) {
                    Label("最近阅读", systemImage: "clock").tag(LibrarySort.recent.rawValue)
                    Label("标题", systemImage: "text.alignleft").tag(LibrarySort.title.rawValue)
                } label: { Text("排序方式") }
                    .pickerStyle(.inline)
                    .accessibilityIdentifier("librarySort")
            } label: { icon(isGrid || onlyList ? "square.grid.2x2" : "list.bullet") }
                .accessibilityLabel(Text("显示方式和排序"))
                .accessibilityIdentifier("libraryView")
        }
    }

    private func tab(_ c: LibraryColumn) -> some View {
        let on = column == c
        return Button { withAnimation(.snappy(duration: 0.2)) { column = c } } label: {
            Text(c.name)
                .font(.subheadline.weight(on ? .semibold : .medium))
                .foregroundStyle(on ? Color.primary : Color.secondary)
                .lineLimit(1)
                .padding(.horizontal, 12)
                .frame(minHeight: 32)
                .background(on ? DuoleafTheme.cardSurface : Color.clear, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? Color.primary.opacity(0.10) : Color.clear, lineWidth: 0.5))
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isHeader, .isSelected] : [])
        .accessibilityIdentifier("column-\(c.rawValue)")
    }

    private func icon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.body.weight(.medium))
            .foregroundStyle(Color.secondary) // grey itself: in a button, .secondary is a paler accent
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }
}
