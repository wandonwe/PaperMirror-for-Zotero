// iOS polish: a paper's details — where it appeared, how often it is cited, its
// journal's open numbers and the reader's own note of the impact factor.
import SwiftUI

struct PaperDetailsSheet: View {
    let url: URL
    @EnvironmentObject private var store: DocumentStore
    @Environment(\.dismiss) private var dismiss
    @AppStorage(DocumentStore.autoMetricsKey) private var automatic = false
    @State private var doi = ""
    @State private var note = JournalNote()
    @State private var working = false
    @State private var problem: String?

    private var info: PaperInfo { store.info(for: url) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(info.title ?? url.deletingPathExtension().lastPathComponent).font(.headline)
                    if let m = info.verified {
                        if m.retracted {
                            Label("这篇论文已被撤稿", systemImage: "exclamationmark.octagon.fill").foregroundStyle(.red)
                        }
                        if let authors = m.byline { row("作者", authors) }
                        if let journal = m.journal { row("期刊", journal) }
                        if let year = m.year { row("年份", String(year)) }
                        if let open = m.openAccess { LabeledContent { open ? Text("是") : Text("否") } label: { Text("开放获取") } }
                    }
                }
                // iOS audit: a record that may be another paper's: both titles side by side, and the reader decides.
                if let m = info.metrics, info.match != .same {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("查到的论文").font(.caption).foregroundStyle(.secondary)
                            Text(verbatim: m.title ?? "—")
                            Text(verbatim: [m.journal, m.year.map(String.init), m.doi].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                        }
                        Button("就是这篇") { store.confirmRecord(url); loadNote() }
                        Button("不是，解除关联", role: .destructive) { store.dropRecord(url); doi = "" }
                    } header: { Text("请核对") } footer: {
                        if info.match == .other { Text("标题和这篇论文不同，读到的可能是参考文献的 DOI。确认前不显示引用数和撤稿状态。") }
                        else { Text("没能确认是不是同一篇。确认前不显示引用数和撤稿状态。") }
                    }
                }
                if let m = info.verified {
                    Section {
                        if let n = m.citations { row("被引次数", "\(n)") }
                        if let f = m.fwci { row("领域加权影响力", f.formatted(.number.precision(.fractionLength(1)))) }
                    } header: { Text("这篇论文") } footer: { Text("领域加权影响力以同领域、同年份的平均水平为 1。") }
                    if m.journal != nil {
                        Section {
                            if let mean = m.journalMean { row("近两年篇均被引", mean.formatted(.number.precision(.fractionLength(1)))) }
                            if let h = m.journalH { row("h 指数", "\(h)") }
                            LabeledContent {
                                TextField("自填", text: $note.impactFactor).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                            } label: { Text("影响因子") }
                            LabeledContent {
                                TextField("自填，如 Q1", text: $note.quartile).textInputAutocapitalization(.characters).autocorrectionDisabled().multilineTextAlignment(.trailing)
                            } label: { Text("分区") }
                        } header: { Text("期刊指标") } footer: {
                            Text("影响因子（JIF）是科睿唯安的授权数据，App 不能直接提供。“近两年篇均被引”由 OpenAlex 按公开数据计算，数值和 JIF 不同。自填的值对同一期刊的论文都有效。")
                        }
                    }
                }
                Section {
                    LabeledContent {
                        TextField(text: $doi, prompt: Text("自动识别，或手动填写")) { Text(verbatim: "DOI") }
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL).multilineTextAlignment(.trailing)
                    } label: { Text(verbatim: "DOI") }
                    Button(action: lookUp) {
                        HStack {
                            if info.metrics == nil { Text("查询文献信息") } else { Text("更新文献信息") }
                            Spacer()
                            if working { ProgressView() }
                        }
                    }
                    .disabled(working)
                    .accessibilityIdentifier("lookUpMetrics")
                    if let link = DOIFinder.clean(doi).flatMap({ URL(string: "https://doi.org/\($0)") }) {
                        Link(destination: link) { Text("在浏览器里打开") }
                    }
                    if let problem { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).font(.footnote) }
                    Toggle(isOn: $automatic) { Text("自动查询文库里的论文") }
                } footer: { Text("数据来自 OpenAlex。只发送论文的 DOI，不发送论文内容；没打开自动查询时，点了查询才联网。") }
            }
            .navigationTitle("论文信息")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
        .onAppear {
            doi = info.metrics?.doi ?? ""
            loadNote()
        }
        .onDisappear(perform: keepNote)
        .task {
            // The DOI printed on the paper is read on the device; asking about it is a tap away.
            guard doi.isEmpty else { return }
            let file = url
            if let found = await Task.detached(operation: { DOIFinder.find(file: file) }).value, doi.isEmpty { doi = found }
        }
        .accessibilityIdentifier("paperDetails")
    }

    private func row(_ name: LocalizedStringKey, _ value: String) -> some View {
        LabeledContent { Text(verbatim: value).monospacedDigit() } label: { Text(name) }
    }

    private func loadNote() { note = info.metrics?.journal.flatMap(store.journalNote) ?? JournalNote() }
    private func keepNote() { if let journal = info.metrics?.journal { store.setJournalNote(journal, note) } }

    private func lookUp() {
        keepNote()
        working = true
        problem = nil
        Task {
            do { try await store.lookUp(url, doi: doi.isEmpty ? nil : doi) } catch { problem = (error as? MetricsError ?? .network).message }
            if let found = info.metrics?.doi { doi = found }
            loadNote()
            working = false
        }
    }
}
