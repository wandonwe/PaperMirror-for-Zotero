// iOS library (2026-12-25): what is said of a paper's state, in two separate places — how far it was
// read (a ring and a percentage, always at the foot) and how much is translated (a capsule).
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
    var percent: Int { Int((fraction * 100).rounded(.down)) }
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

struct ReadingProgressLabel: View {
    let progress: ReadingProgress
    @ScaledMetric(relativeTo: .caption) private var size = 13.0

    var body: some View {
        Group {
            switch progress {
            case .unread: Text("未读")
            case .opened: Text("已打开")
            case let .page(at, pages):
                HStack(spacing: 5) {
                    ZStack {
                        Circle().stroke(Color.secondary.opacity(0.3), lineWidth: 2)
                        Circle().trim(from: 0, to: progress.fraction).stroke(Color.accentColor, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
                    }
                    .frame(width: size, height: size)
                    Text(verbatim: "\(progress.percent)%").monospacedDigit()
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text("读到 \(at)/\(pages)"))
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
}

/// "译 8/9" or "已译完", in soft green on glass that reads on a white page as well as on a dark card.
struct TranslationBadge: View {
    let progress: TranslationProgress

    var body: some View {
        Group {
            switch progress {
            case .whole: Text("已译完")
            case let .part(n, pages): Text("译 \(n)/\(pages)").monospacedDigit().accessibilityLabel(Text("已译 \(n)/\(pages)"))
            }
        }
        .font(.caption2.weight(.semibold))
        .foregroundStyle(DuoleafTheme.done)
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(DuoleafTheme.badgeTint, in: Capsule())
        .background(.ultraThinMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(DuoleafTheme.done.opacity(0.25), lineWidth: 0.5))
    }
}
