// iOS settings (2026-12-25): the translation engine — service, model, key, address — edited as a draft
// with its own Cancel and Save, a page below the settings.
import SwiftUI

struct EngineSettingsView: View {
    /// Below this page (in the settings' navigation path).
    enum Page: Hashable { case providers, models }

    let settings: TranslationSettings
    /// After Save: whether a key changed.
    let onSaved: (Bool) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var draft = EngineDraft()
    @State private var before: EngineDraft?
    @State private var discarding = false
    @State private var error: String?
    @State private var sharing: [ProviderOption] = []
    /// M5b: "Test connection".
    @StateObject private var tester = ConnectionTester()

    private var option: ProviderOption { draft.option }
    private var changed: Bool { before.map { $0 != draft } ?? false }

    var body: some View {
        Form {
            Section {
                NavigationLink(value: Page.providers) { LabeledContent { Text(verbatim: option.name) } label: { Label { Text("服务商") } icon: { ProviderIcon(id: draft.provider) } } }
                    .accessibilityIdentifier("providerRow")
                // iOS polish: the model from the catalogue; DeepL has none to choose.
                if draft.provider != "deepl" {
                    NavigationLink(value: Page.models) {
                        LabeledContent {
                            if !draft.current.model.isEmpty { Text(verbatim: draft.current.model) }
                            else if let name = ModelCatalog.all[draft.provider]?.default { Text(verbatim: name) }
                            else { Text("默认") }
                        } label: { SettingsLabel("模型", symbol: "cpu", color: DuoleafTheme.SettingsPalette.model) }
                        .lineLimit(1)
                    }
                    .accessibilityIdentifier("modelRow")
                }
            }
            Section {
                if option.needsKey {
                    LabeledContent {
                        SecureField(text: $draft.current.key, prompt: draft.hasKey ? Text("已保存（输入新的以替换）").foregroundColor(DuoleafTheme.done) : Text("未填写")) { Text("API 密钥") }
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .multilineTextAlignment(.trailing)
                    } label: { SettingsLabel("API 密钥", symbol: "key.fill", color: DuoleafTheme.SettingsPalette.apiKey) }
                }
                LabeledContent {
                    TextField(text: $draft.current.baseURL, prompt: option.baseURLHint.isEmpty ? Text("默认") : Text(verbatim: option.baseURLHint)) { Text("接口地址") }
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .multilineTextAlignment(.trailing)
                } label: { SettingsLabel("接口地址", symbol: "link", color: DuoleafTheme.SettingsPalette.neutral) }
                test
            } footer: {
                if option.needsKey { Text("密钥只存在本机钥匙串里，只发给你选的服务商。") }
            }
            if option.needsKey, draft.hasKey {
                Section { Button(role: .destructive) { draft.removeKey() } label: { SettingsLabel("删除已保存的密钥", symbol: "trash.fill", color: .red).foregroundStyle(Color.red) } }
            } else if draft.isRemovingKey {
                Section { Button { draft.restoreKey() } label: { SettingsLabel("恢复密钥", symbol: "arrow.uturn.backward", color: DuoleafTheme.SettingsPalette.neutral).foregroundStyle(Color.primary) } } footer: { Text("点“保存”后才会删除；点“取消”则保留。") }
            }
            // 0.2: down here, for who looks for it: several models name the same thing differently in one paper.
            Section {
                NavigationLink(value: SettingsView.Page.parallel) {
                    LabeledContent {
                        if sharing.isEmpty { Text("关") } else { Text("\(sharing.count + 1) 家") }
                    } label: { SettingsLabel("多引擎并行", symbol: "arrow.triangle.branch", color: DuoleafTheme.SettingsPalette.connection) }
                }
                .accessibilityIdentifier("parallelRow")
            } header: { Text("高级") } footer: { Text("几家同时翻译更快，但同一个术语可能译法不同。") }
            if let error { Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(DuoleafTheme.warning) } }
        }
        .navigationTitle("翻译引擎")
        .navigationBarTitleDisplayMode(.inline)
        // Cancel stands where Back would: what is typed is never lost by a swipe.
        .navigationBarBackButtonHidden()
        .interactiveDismissDisabled(changed)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("取消") { if changed { discarding = true } else { dismiss() } }.accessibilityIdentifier("cancelEngine") }
            ToolbarItem(placement: .confirmationAction) { Button(action: save) { Text("保存").fontWeight(.semibold).foregroundColor(.accentColor) }.accessibilityIdentifier("saveEngine") }
        }
        .confirmationDialog("放弃未保存的修改？", isPresented: $discarding, titleVisibility: .visible) {
            Button("放弃修改", role: .destructive) { dismiss() }
            Button("继续编辑", role: .cancel) {}
        }
        .navigationDestination(for: Page.self) { page in
            switch page {
            case .providers: ProviderPicker(draft: $draft)
            case .models: ModelPicker(provider: draft.provider, model: $draft.current.model)
            }
        }
        .onAppear {
            sharing = settings.sharing
            // Back from a list: what was typed stays.
            guard before == nil else { return }
            draft = EngineDraft(settings)
            before = draft
        }
        .onDisappear { tester.cancel() }
        // iOS audit: a result is about the fields it was asked with.
        .onChange(of: draft) { _ in tester.cancel() }
    }

    /// M5b: the plugin's own connection test, with the fields as typed.
    @ViewBuilder private var test: some View {
        Button {
            let f = draft.current
            Task { await tester.run(provider: draft.provider, baseURL: f.baseURL, model: f.model, typedKey: f.key) }
        } label: {
            HStack {
                SettingsLabel("测试连接", symbol: "bolt.horizontal.fill", color: DuoleafTheme.SettingsPalette.connection).foregroundStyle(draft.canTest ? Color.primary : Color.secondary)
                Spacer()
                switch tester.state {
                case .running: ProgressView()
                case let .finished(result) where result.ok:
                    Label { Text(verbatim: "\(result.ms) ms").monospacedDigit() } icon: { Image(systemName: "checkmark.circle") }
                        .font(.subheadline).foregroundStyle(DuoleafTheme.done)
                default: EmptyView()
                }
            }
            .contentShape(Rectangle())
        }
        .disabled(tester.state == .running || !draft.canTest)
        .accessibilityIdentifier("testConnection")
        // Why it failed, in full.
        if case let .finished(result) = tester.state, !result.ok {
            Label { Text(verbatim: result.detail ?? "") } icon: { Image(systemName: "exclamationmark.triangle") }
                .font(.footnote).foregroundStyle(DuoleafTheme.warning)
        }
    }

    private func save() {
        guard let before else { return }
        do {
            let keyChanged = try draft.save(to: settings, from: before)
            onSaved(keyChanged)
            dismiss()
        } catch {
            // Nothing was saved, and what was typed stays on the page.
            self.error = String(localized: "没有保存：钥匙串不可用（\(error.localizedDescription)）")
        }
    }
}

/// M5b: the state of "Test connection".
@MainActor
final class ConnectionTester: ObservableObject {
    enum State: Equatable { case idle, running, finished(ConnectionProbe.Result) }
    @Published var state: State = .idle
    private let probe = ConnectionProbe()

    func run(provider: String, baseURL: String, model: String, typedKey: String) async {
        state = .running
        guard let result = await probe.run(provider: provider, baseURL: baseURL, model: model, typedKey: typedKey) else { return }
        state = .finished(result)
    }

    func cancel() {
        probe.cancel()
        state = .idle
    }
}
