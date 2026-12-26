// iOS polish: pages shared out among several services, as in the plugin. Each switch counts at once.
import SwiftUI

struct ParallelEnginesView: View {
    let settings: TranslationSettings
    @State private var on = false
    @State private var engines: Set<String> = []
    @State private var partners: [ProviderOption] = []

    private var possible: Bool { !partners.isEmpty && settings.provider != "deepl" }

    var body: some View {
        Form {
            Section {
                Toggle(isOn: Binding(get: { on }, set: { on = $0; settings.setParallel(on, engines) })) {
                    SettingsLabel("多引擎并行", symbol: "arrow.triangle.branch", color: DuoleafTheme.SettingsPalette.connection)
                }
                    .tint(DuoleafTheme.switchOn)
                    .disabled(!possible)
                    .accessibilityIdentifier("parallelToggle")
            } footer: {
                if partners.isEmpty { Text("先为另一家服务商保存密钥，就能让几家同时翻译。") }
                else { Text("每页只交给一家翻译，不会重复收费；正在读的页交给最快的一家。各家译法略有不同，讲究前后一致时建议只用一家。") }
            }
            if on, possible {
                Section {
                    ForEach(partners) { o in
                        Toggle(isOn: Binding(get: { engines.contains(o.id) }, set: { choose(o.id, $0) })) {
                            Label {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(verbatim: o.name)
                                    let own = settings.profile(o.id).model
                                    Text(verbatim: own.isEmpty ? (ModelCatalog.all[o.id]?.default ?? "") : own).font(.caption).foregroundStyle(.secondary)
                                }
                            } icon: { ProviderIcon(id: o.id) }
                        }
                        .tint(DuoleafTheme.switchOn)
                    }
                } header: { Text("一起翻译的服务商") }
            }
        }
        .navigationTitle("多引擎并行")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            on = settings.parallelEnabled
            engines = Set(settings.parallelProviders)
            partners = settings.partners(of: settings.provider)
        }
    }

    private func choose(_ id: String, _ chosen: Bool) {
        if chosen { engines.insert(id) } else { engines.remove(id) }
        settings.setParallel(on, engines)
    }
}
