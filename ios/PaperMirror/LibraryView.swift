// TRACE 6.0 (iOS M2a): the list of papers; + imports a PDF from the Files app.
import SwiftUI
import UniformTypeIdentifiers

struct LibraryView: View {
    @EnvironmentObject private var store: DocumentStore
    @State private var importing = false
    @State private var showSettings = false

    var body: some View {
        NavigationStack {
            Group {
                if store.documents.isEmpty {
                    VStack(spacing: 12) {
                        Image(systemName: "doc.text.magnifyingglass").font(.system(size: 44)).foregroundStyle(.secondary)
                        Text("还没有论文").font(.headline)
                        Text("点右上角 + 从“文件”导入 PDF，或在别的 App 里用“分享 → PaperMirror”打开。")
                            .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    .padding(32)
                } else {
                    List {
                        ForEach(store.documents, id: \.self) { url in
                            Button { store.opened = url } label: {
                                Label(url.deletingPathExtension().lastPathComponent, systemImage: "doc.richtext")
                                    .lineLimit(2)
                            }
                        }
                        .onDelete { offsets in offsets.map { store.documents[$0] }.forEach(store.delete) }
                    }
                }
            }
            .navigationTitle("PaperMirror")
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("设置")
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { importing = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("导入 PDF")
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf], allowsMultipleSelection: false) { result in
                if case let .success(urls) = result, let url = urls.first { store.open(importing: url) }
            }
            .navigationDestination(isPresented: Binding(get: { store.opened != nil }, set: { if !$0 { store.opened = nil } })) {
                if let url = store.opened { ReaderView(document: url) }
            }
            .alert("无法导入", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
                Button("好") { store.lastError = nil }
            } message: { Text(store.lastError ?? "") }
        }
    }
}
