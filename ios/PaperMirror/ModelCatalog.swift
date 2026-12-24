// iOS polish: the plugin's model catalogue (src/translation/providers/modelCatalog.ts,
// written to Web/models.json by scripts/build-web.mjs) and the page to choose from
// it. A list to pick from, never a limit: any other model can be typed.
import SwiftUI

struct CatalogModel: Decodable, Equatable, Identifiable {
    let id: String
    let group: String
    let free: Bool?
}

struct ProviderModels: Decodable, Equatable {
    /// The day the list was last checked against the service's own pages.
    let checked: String
    /// What an empty model field uses.
    let `default`: String
    let models: [CatalogModel]
}

enum ModelCatalog {
    static let groups = ["recommended", "quality", "fast", "preview", "legacy"]
    static let all: [String: ProviderModels] = load(Bundle.main.url(forResource: "models", withExtension: "json", subdirectory: "Web"))

    static func load(_ url: URL?) -> [String: ProviderModels] {
        guard let url, let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: ProviderModels].self, from: data)) ?? [:]
    }

    static func name(of group: String) -> LocalizedStringKey {
        switch group {
        case "recommended": return "推荐"
        case "quality": return "高质量"
        case "fast": return "快速省钱"
        case "preview": return "预览版"
        default: return "旧版"
        }
    }
}

/// The models of one service, by group; the default first, a typed one last.
struct ModelPicker: View {
    let provider: String
    @Binding var model: String
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""

    private var catalog: ProviderModels? { ModelCatalog.all[provider] }

    var body: some View {
        Form {
            if let catalog {
                Section {
                    choice("", title: Text("默认"), detail: catalog.default)
                } footer: { Text("默认型号兼顾速度和价格，适合大多数论文。") }
                ForEach(ModelCatalog.groups, id: \.self) { group in
                    let models = catalog.models.filter { $0.group == group }
                    if !models.isEmpty {
                        Section { ForEach(models) { m in choice(m.id, title: Text(verbatim: m.id), free: m.free == true) } } header: { Text(ModelCatalog.name(of: group)) }
                    }
                }
            }
            Section {
                TextField(text: $typed, prompt: Text("型号名称")) { Text("其他型号") }
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onSubmit(useTyped)
                Button("使用这个型号", action: useTyped).disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty)
            } header: { Text("其他型号") } footer: {
                if let catalog { Text("目录核对于 \(catalog.checked)。换型号后，已译的页会用新型号重新翻译。") }
            }
        }
        .navigationTitle("模型")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { if !model.isEmpty, catalog?.models.contains(where: { $0.id == model }) != true { typed = model } }
    }

    private func useTyped() {
        let t = typed.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty else { return }
        model = t
        dismiss()
    }

    private func choice(_ id: String, title: Text, detail: String? = nil, free: Bool = false) -> some View {
        Button {
            model = id
            dismiss()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    title.foregroundStyle(Color.primary)
                    if let detail { Text(verbatim: detail).font(.footnote).foregroundStyle(.secondary) }
                }
                if free { Text("免费").font(.caption2.weight(.semibold)).foregroundStyle(DuoleafTheme.secondaryLeaf) }
                Spacer()
                if model == id { Image(systemName: "checkmark").foregroundStyle(Color.accentColor).fontWeight(.semibold) }
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(model == id ? [.isSelected] : [])
    }
}
