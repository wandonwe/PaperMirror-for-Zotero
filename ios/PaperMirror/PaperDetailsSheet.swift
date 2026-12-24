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

    /// The record found is about another paper, by its title: a wrong DOI was read.
    static func differs(_ a: String?, _ b: String?) -> Bool {
        guard let a, let b else { return false }
        let words = { (s: String) in Set(s.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 3 }) }
        let x = words(a), y = words(b)
        guard x.count > 2, y.count > 2 else { return false }
        return Double(x.intersection(y).count) < 0.4 * Double(min(x.count, y.count))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(info.title ?? url.deletingPathExtension().lastPathComponent).font(.headline)
                    if let m = info.metrics {
                        if m.retracted {
                            Label("这篇论文已被撤稿", systemImage: "exclamationmark.octagon.fill").foregroundStyle(.red)
                        }
                        if let journal = m.journal { row("期刊", journal) }
                        if let year = m.year { row("年份", String(year)) }
                        if let open = m.openAccess { LabeledContent { open ? Text("是") : Text("否") } label: { Text("开放获取") } }
                    }
                }
                if let m = info.metrics {
                    if let other = m.title, Self.differs(info.title, other) {
                        Section { Label("查到的是另一篇：\(other)。请核对 DOI。", systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                    }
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
                        TextField(text: $doi, prompt: Text(verbatim: "10.…")) { Text(verbatim: "DOI") }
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
