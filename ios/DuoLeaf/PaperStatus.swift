// iOS library (2026-12-26): a paper's state in one line, each thing said once — "已读 4/9 页 · 已译完":
// grey for how far it was read (0.2: red is left to a retraction), green once all of it is translated.
import SwiftUI

/// How far the reader got.
enum ReadingProgress: Equatable {
    case unread
    /// Opened, its length not known yet.
    case opened
    case page(Int, of: Int)

    init(_ info: PaperInfo) {
        if info.opened == nil { self = .unread }
        else if info.pages <= 0 { self = .opened }
        else { self = .page(min(max(info.lastPage, 1), info.pages), of: info.pages) }
    }

    /// 0 to 1; whole only on the last page.
    var fraction: Double {
        if case let .page(at, pages) = self { return Double(at) / Double(pages) }
        return 0
    }

    /// Read to the last page.
    var isFinished: Bool {
        if case let .page(at, pages) = self { return at >= pages }
        return false
    }
}

/// How much of the paper is translated; nothing is said while nothing is.
enum TranslationProgress: Equatable {
    case part(Int, of: Int)
    case whole

    init?(_ info: PaperInfo) {
        guard info.pages > 0, !info.translated.isEmpty else { return nil }
        self = info.translated.count >= info.pages ? .whole : .part(info.translated.count, of: info.pages)
    }
}

struct ReadingText: View {
    let progress: ReadingProgress

    var body: some View {
        switch progress {
        case .unread: Text("未读").foregroundStyle(.secondary)
        case .opened: Text("已打开").foregroundStyle(.secondary)
        case .page where progress.isFinished: Text("已读完").foregroundStyle(.secondary)
        case let .page(at, pages): Text("已读 \(at)/\(pages) 页").monospacedDigit().foregroundStyle(.secondary)
        }
    }
}

struct TranslationText: View {
    let progress: TranslationProgress

    var body: some View {
        switch progress {
        case .whole: Text("已译完").foregroundStyle(DuoleafTheme.done)
        case let .part(n, pages): Text("已译 \(n)/\(pages) 页").monospacedDigit().foregroundStyle(.secondary)
        }
    }
}

struct PaperStatusLine: View {
    let info: PaperInfo

    var body: some View {
        let translated = TranslationProgress(info)
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 4) {
                ReadingText(progress: ReadingProgress(info))
                if let translated {
                    Text(verbatim: "·").foregroundStyle(.secondary).accessibilityHidden(true)
                    TranslationText(progress: translated)
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                ReadingText(progress: ReadingProgress(info))
                if let translated { TranslationText(progress: translated) }
            }
        }
        .font(.caption.weight(.medium))
        .lineLimit(1)
    }
}
