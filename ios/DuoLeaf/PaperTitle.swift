// iOS library (2026-12-26): which words are a paper's title. The reader page finds it from the page's structure
// (src/web/paperTitle.ts, the same expressions; iosReaderActions60 compares them); here a title kept earlier is
// checked by the same rules, and a paper not opened yet gets one from its file.
import Foundation
import PDFKit
import UIKit

enum PaperTitle {
    static let sectionLabel = #"^((open access|original|regular|full length|invited|clinical|brief|short|rapid|mini|special|scientific|technical|research|review|reviews and|case|systematic) )*(articles?|papers?|research|investigations?|contributions?|communications?|reports?|reviews?|letters?|notes?|series|work|study|editorial|commentary|perspectives?|viewpoint|open access|in depth|letter to the editor|article in press|accepted manuscript|author manuscript|hhs public access|论著|综述|原著|临床研究|临床论著|病例报告)( open access)?$"#
    static let journalName = #"^(the )?((american|british|european|international|asian|chinese|japanese|korean|canadian|indian|scandinavian|open) )*(journal|annals|archives|proceedings|bulletin|transactions|acta)( |$)"#
    static let notATitle = #"^(abstract|introduction|background|key ?points?|keywords|summary|contents lists?|available online|downloaded from|see (also|related)|doi|https?|copyright|lippincott|elsevier|springer|wiley|powerpoint|microsoft|untitled|title|document|pdf|arxiv|author|subject|layout \d)\b"#

    private static func plain(_ s: String) -> String {
        s.lowercased().split { !($0.isLetter || $0.isNumber) }.joined(separator: " ")
    }
    private static func matches(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }

    /// "ORIGINAL ARTICLE", "R E S E A R C H", "ORIGINAL ARTICLE/Medical physics": the kind of article and the journal's section.
    static func isSectionLabel(_ raw: String) -> Bool {
        let p = plain(raw)
        if matches(p, sectionLabel) || matches(p, #"^\p{L}( \p{L}){4,}$"#) { return true }
        let parts = raw.split { "•·|/".contains($0) }.map { plain(String($0)) }.filter { !$0.isEmpty }
        guard parts.count > 1, matches(parts[0], sectionLabel) else { return false }
        return parts.dropFirst().joined(separator: " ").split(separator: " ").count <= 4
    }

    /// The words as a title, or nil: not a label, a journal, a publisher, a file name, or only two words.
    static func meaningful(_ raw: String) -> String? {
        let t = raw.replacingOccurrences(of: "<[^<>]{1,20}>", with: "", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard (8 ... 300).contains(t.count), !isSectionLabel(t) else { return nil }
        let p = plain(t), words = p.split(separator: " ").count
        if matches(p, notATitle) || (words <= 9 && matches(p, journalName)) { return nil }
        if matches(t.lowercased(), #"\.(docx?|pdf|tex|dvi|indd|qxd|pptx?)$"#) || matches(t, #"^[A-Za-z0-9_.-]+$"#) { return nil }
        return words >= 3 || matches(t, #"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]"#) ? t : nil
    }

    /// A line of the first page and the size of its type.
    struct Line: Equatable {
        var text: String
        var size: CGFloat
    }

    /// The file's own title if it is printed on the page; else the largest lines that read like a title; else the file's.
    static func choose(metadata: String?, lines: [Line]) -> String? {
        let own = metadata.flatMap(meaningful)
        if let own, RecordMatch.plain(lines.map(\.text).joined()).contains(RecordMatch.plain(own)) { return own }
        // Lines of one size, one after another, are one text.
        var texts: [Line] = []
        for line in lines where !line.text.trimmingCharacters(in: .whitespaces).isEmpty {
            if let last = texts.last, abs(last.size - line.size) < 0.6 { texts[texts.count - 1].text += " " + line.text } else { texts.append(line) }
        }
        let sizes = lines.map(\.size).sorted()
        let usual = sizes.isEmpty ? 0 : sizes[sizes.count / 2]
        var best: Line?
        for text in texts where text.size >= usual * 1.25 {
            if let t = meaningful(text.text), text.size > (best?.size ?? 0) * 1.05 { best = Line(text: t, size: text.size) }
        }
        return best?.text ?? own
    }

    /// Reads a paper's first page; off the main thread.
    static func find(in pdf: PDFDocument) -> String? {
        let metadata = pdf.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String
        guard let text = pdf.page(at: 0)?.attributedString else { return metadata.flatMap(meaningful) }
        let string = text.string as NSString
        var lines: [Line] = []
        string.enumerateSubstrings(in: NSRange(location: 0, length: string.length), options: .byLines) { line, range, _, _ in
            guard let line, range.length > 0 else { return }
            // The size most of the line is set in (a drop cap or a footnote mark is not).
            var sizes: [CGFloat: Int] = [:]
            text.enumerateAttribute(.font, in: range) { font, part, _ in
                if let font = font as? UIFont { sizes[font.pointSize, default: 0] += part.length }
            }
            lines.append(Line(text: line, size: sizes.max { $0.value < $1.value }?.key ?? 0))
        }
        return choose(metadata: metadata, lines: lines)
    }
}
