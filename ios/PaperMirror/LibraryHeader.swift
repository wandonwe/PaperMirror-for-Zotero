// iOS library (2026-12-25): "All Papers" with the order and the layout beside it.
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

struct LibraryHeader: View {
    @Binding var sort: String
    @Binding var layout: String
    /// Very large type: rows only, so there is nothing to switch.
    let onlyList: Bool

    private var isGrid: Bool { LibraryLayout(rawValue: layout) == .grid }

    var body: some View {
        HStack(spacing: 4) {
            Text("全部论文").font(.headline).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            Menu {
                Picker(selection: $sort) {
                    Label("最近阅读", systemImage: "clock").tag(LibrarySort.recent.rawValue)
                    Label("标题", systemImage: "textformat").tag(LibrarySort.title.rawValue)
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
