// iOS library (2026-12-26): the two columns, all papers and the favourites, with the order and the layout beside them.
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
    case all, starred

    var name: LocalizedStringKey { self == .all ? "全部论文" : "收藏" }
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
            HStack(spacing: 18) {
                ForEach(LibraryColumn.allCases, id: \.self) { c in
                    Button { withAnimation(.snappy(duration: 0.2)) { column = c } } label: {
                        Text(c.name)
                            .font(.headline)
                            .foregroundStyle(column == c ? Color.primary : Color.secondary)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(column == c ? [.isHeader, .isSelected] : [])
                    .accessibilityIdentifier("column-\(c.rawValue)")
                }
            }
            Spacer(minLength: 8)
            Menu {
                Picker(selection: $sort) {
                    Label("最近阅读", systemImage: "clock").tag(LibrarySort.recent.rawValue)
                    Label("标题", systemImage: "text.alignleft").tag(LibrarySort.title.rawValue)
                } label: { Text("排序方式") }
                    .pickerStyle(.inline)
            } label: { icon("arrow.up.arrow.down") }
                .accessibilityLabel(Text("排序方式"))
                .accessibilityIdentifier("librarySort")
            if !onlyList {
                // The button shows what a tap leads to, as in Files.
                Button { withAnimation(.snappy(duration: 0.25)) { layout = (isGrid ? LibraryLayout.list : .grid).rawValue } } label: {
                    icon(isGrid ? "list.bullet" : "square.grid.2x2")
                }
                .accessibilityLabel(isGrid ? Text("切换到列表") : Text("切换到网格"))
                .accessibilityIdentifier("libraryLayout")
            }
        }
        .padding(.leading, 4)
    }

    private func icon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.body.weight(.medium))
            .foregroundStyle(Color.secondary) // grey itself: in a button, .secondary is a paler accent
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }
}
