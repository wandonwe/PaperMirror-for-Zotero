// TRACE 6.0 (iOS M3b; 2026-12-25): the settings. Everything on this page counts at once; the
// translation engine, whose key and address belong together, is a page below with its own Save.
// TranslationSettings holds the values, EngineSettingsView, ParallelEnginesView and ProviderPicker the pages.
import SwiftUI

struct SettingsView: View {
    enum Page: Hashable { case engine, parallel, privacy }

    private let settings: TranslationSettings
    /// M5a: called once when the settings are closed, with whether anything a reader page reads changed.
    private let onClosed: ((Bool) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var sync: LibrarySync
    @State private var path = NavigationPath()
    @State private var before: SettingsSnapshot?
    @State private var keyChanged = false

    // What the page shows; each is written as it changes.
    @State private var provider = Providers.all[0]
    @State private var hasKey = false
    @State private var sharing: [ProviderOption] = []
    @State private var target = "zh-CN"
    @State private var whileReading = true
    @State private var references = false
    @AppStorage(DocumentStore.autoMetricsKey) private var automatic = false

    @MainActor init(settings: TranslationSettings? = nil, onClosed: ((Bool) -> Void)? = nil) {
        self.settings = settings ?? TranslationSettings()
        self.onClosed = onClosed
    }

    private var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }

    var body: some View {
        NavigationStack(path: $path) {
            Form {
                brand
                translation
                reading
                if LibrarySync.offered { SyncSection(sync: sync) }
                about
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button { dismiss() } label: { Text("完成").fontWeight(.semibold).foregroundColor(.accentColor) }.accessibilityIdentifier("closeSettings") } }
            .navigationDestination(for: Page.self) { page in
                switch page {
                case .engine: EngineSettingsView(settings: settings) { key in keyChanged = keyChanged || key; show() }
                case .parallel: ParallelEnginesView(settings: settings)
                case .privacy: PrivacyPage(receivers: receivers, synced: sync.isOn)
                }
            }
            .onAppear(perform: show)
        }
        // The whole sheet, not a page in it: closed by "Done" or by a swipe, the reader hears of it once.
        .onAppear {
            guard before == nil else { return }
            before = SettingsSnapshot(settings)
            #if DEBUG
            // CI's screenshots: `-PMSettingsPage engine | providers | parallel`.
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-PMSettingsPage"), i + 1 < args.count {
                path.append(args[i + 1] == "parallel" ? Page.parallel : .engine)
                if args[i + 1] == "providers" { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { path.append(EngineSettingsView.Page.providers) } }
            }
            #endif
        }
        .onDisappear { onClosed?(keyChanged || before != SettingsSnapshot(settings)) }
    }

    /// The app and whether translating can start.
    private var brand: some View {
        Section {
            HStack(spacing: 14) {
                Image("BrandMark").resizable().frame(width: 56, height: 56).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("霜叶").font(.title3.weight(.semibold))
                    keyStatus
                }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
        }
    }

    private var translation: some View {
        Section {
            NavigationLink(value: Page.engine) {
                LabeledContent { Text(verbatim: provider.name) } label: { SettingsLabel("翻译引擎", symbol: "sparkles", color: DuoleafTheme.SettingsPalette.provider) }
            }
            .accessibilityIdentifier("engineRow")
            Picker(selection: Binding(get: { target }, set: { target = $0; settings.targetLanguage = $0 })) {
                Text("简体中文").tag("zh-CN")
                Text("繁體中文").tag("zh-TW")
                Text("English").tag("en")
            } label: { SettingsLabel("译文语言", symbol: "globe", color: DuoleafTheme.SettingsPalette.language) }
        } header: { Text("翻译") }
    }

    private var reading: some View {
        Section {
            Toggle(isOn: Binding(get: { whileReading }, set: { whileReading = $0; settings.translateWhileReading = $0 })) { SettingsLabel("边读边译", symbol: "book.fill", color: DuoleafTheme.SettingsPalette.reading) }
                .tint(DuoleafTheme.switchOn)
            Toggle(isOn: Binding(get: { references }, set: { references = $0; settings.translateReferences = $0 })) { SettingsLabel("翻译参考文献", symbol: "text.book.closed.fill", color: DuoleafTheme.SettingsPalette.references) }
                .tint(DuoleafTheme.switchOn)
            Toggle(isOn: $automatic) { SettingsLabel("自动查询文库里的论文", symbol: "magnifyingglass", color: DuoleafTheme.SettingsPalette.language) }
                .tint(DuoleafTheme.switchOn)
                .accessibilityIdentifier("autoMetricsToggle")
        } header: { Text("阅读") } footer: {
            VStack(alignment: .leading, spacing: 8) {
                Text("点过一次“翻译这篇”后，读到哪里译到哪里，只提前译后面一两页；下次打开这篇会接着译。译过的页存在本机，再看时不用重译；换服务商、模型或译文语言后要重新翻译。")
                Text("参考文献建议保留英文，方便检索，也省用量。自动查询只把 DOI 发给 OpenAlex，用来显示期刊、引用数和撤稿。")
            }
        }
    }

    private var about: some View {
        Section {
            NavigationLink(value: Page.privacy) { SettingsLabel("隐私与数据去向", symbol: "hand.raised.fill", color: DuoleafTheme.SettingsPalette.privacy) }
            LabeledContent { Text(verbatim: version) } label: { SettingsLabel("版本", symbol: "info", color: DuoleafTheme.SettingsPalette.neutral) }
        } header: { Text("关于") }
    }

    /// iOS audit: who receives the text, as chosen now.
    private var receivers: String { ([provider] + sharing).map(\.name).formatted(.list(type: .and)) }

    /// Whether translating can start: the service and whether its key is saved.
    private var keyStatus: some View {
        let name = provider.name
        return HStack(spacing: 5) {
            if !provider.needsKey {
                Image(systemName: "checkmark.circle.fill").accessibilityHidden(true)
                Text("\(name) · 不需要密钥")
            } else if hasKey {
                Image(systemName: "checkmark.circle.fill").accessibilityHidden(true)
                Text("\(name) · 密钥已保存")
            } else {
                Image(systemName: "exclamationmark.circle.fill").accessibilityHidden(true)
                Text("\(name) · 还没有密钥")
            }
        }
        .foregroundStyle(hasKey || !provider.needsKey ? DuoleafTheme.done : DuoleafTheme.warning)
        .font(.subheadline)
    }

    /// The values as they are now: when the page opens, and back from a page below.
    private func show() {
        provider = Providers.option(settings.provider)
        hasKey = settings.hasKey(provider.id)
        sharing = settings.sharing
        target = settings.targetLanguage
        whileReading = settings.translateWhileReading
        references = settings.translateReferences
    }
}

/// Where the papers are kept and who receives their text.
private struct PrivacyPage: View {
    let receivers: String
    let synced: Bool

    var body: some View {
        Form {
            Section {
                if synced { Text("PDF 和译文存在这台设备和你自己的 iCloud 里，开发者不收集任何数据。翻译或解释时，相关文字会发给你选的服务：\(receivers)。") }
                else { Text("PDF 和译文存在这台设备上，开发者不收集任何数据。翻译或解释时，相关文字会发给你选的服务：\(receivers)。") }
            }
            Section { Text("密钥只存在本机钥匙串里，只发给你选的服务商。") }
            Section { Text("数据来自 OpenAlex。只发送论文的 DOI，不发送论文内容；没打开自动查询时，点了查询才联网。") } header: { Text("论文信息") }
        }
        .navigationTitle("隐私与数据去向")
        .navigationBarTitleDisplayMode(.inline)
    }
}
