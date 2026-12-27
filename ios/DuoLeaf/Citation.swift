// DuoLeaf 0.2: a paper's reference, ready to paste — in the AMA style of medical journals and as BibTeX — from its
// checked record. Plain text: the italics of the journal's name are the writer's to set.
import Foundation

/// A name taken apart: what is written first in a reference, and the rest.
struct AuthorName: Equatable {
    let family: String
    let given: String
    var suffix = ""

    private static let particles: Set<String> = ["van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "du", "la", "le", "ter", "ten", "af", "al", "el", "bin", "ibn"]

    /// "Li Chen", "Jan van der Berg", "John Smith Jr", "Chen, Li"; a Chinese name stays whole.
    init(_ raw: String) {
        let name = raw.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        if name.unicodeScalars.contains(where: { $0.value > 0x2E80 }) { (family, given) = (name, ""); return }
        if let comma = name.firstIndex(of: ",") {
            family = String(name[..<comma]).trimmingCharacters(in: .whitespaces)
            given = String(name[name.index(after: comma)...]).trimmingCharacters(in: .whitespaces)
            return
        }
        var words = name.split(separator: " ").map(String.init)
        if words.count > 2, let last = words.last, last.range(of: #"^(?:Jr|Sr|II|III|IV)\.?$"#, options: .regularExpression) != nil {
            suffix = last.replacingOccurrences(of: ".", with: "")
            words.removeLast()
        }
        guard words.count > 1 else { (family, given) = (name, ""); return }
        var first = words.count - 1
        while first > 1, Self.particles.contains(words[first - 1]) { first -= 1 }
        family = words[first...].joined(separator: " ")
        given = words[..<first].joined(separator: " ")
    }

    /// "Jean-Pierre A." is "JPA".
    var initials: String {
        given.split(whereSeparator: { " -‐.".contains($0) }).compactMap(\.first).filter(\.isLetter).map { String($0).uppercased() }.joined()
    }
    var ama: String { [family, initials, suffix].filter { !$0.isEmpty }.joined(separator: " ") }
}

enum Citation {
    /// AMA, 11th edition: up to six authors, else three and "et al".
    static func ama(_ m: PaperMetrics) -> String {
        let names = m.everyAuthor.map { AuthorName($0).ama }
        let count = max(m.authorCount, names.count)
        var parts: [String] = []
        if !names.isEmpty { parts.append(count > 6 || count > names.count ? names.prefix(3).joined(separator: ", ") + ", et al." : names.joined(separator: ", ") + ".") }
        if let title = title(m) { parts.append(title + (title.last.map { "?!.".contains($0) } == true ? "" : ".")) }
        if m.retracted { parts.append("Retracted.") }
        if let journal = m.journal { parts.append(journal + ".") }
        var place = m.year.map(String.init) ?? ""
        if let volume = m.volume { place += ";" + volume + (m.issue.map { "(\($0))" } ?? "") } else if let issue = m.issue { place += ";(\(issue))" }
        if let pages = pages(m, dash: "-") { place += ":" + pages }
        if !place.isEmpty { parts.append(place + ".") }
        parts.append("doi:" + m.doi)
        return parts.joined(separator: " ")
    }

    static func bibTeX(_ m: PaperMetrics) -> String {
        let names = m.everyAuthor.map(AuthorName.init)
        var fields: [(String, String)] = []
        if !names.isEmpty {
            var list = names.map { n -> String in
                let family = n.given.isEmpty ? "{\(escape(n.family))}" : escape(n.family)
                return [family, n.suffix, escape(n.given)].filter { !$0.isEmpty }.joined(separator: ", ")
            }
            if m.authorCount > names.count { list.append("others") }
            fields.append(("author", list.joined(separator: " and ")))
        }
        // Braces twice: the capitals of the title stay ("CT", "Hounsfield").
        if let title = title(m) { fields.append(("title", "{\(escape(title))}")) }
        if let journal = m.journal { fields.append(("journal", escape(journal))) }
        if let year = m.year { fields.append(("year", String(year))) }
        if let volume = m.volume { fields.append(("volume", escape(volume))) }
        if let issue = m.issue { fields.append(("number", escape(issue))) }
        if let pages = pages(m, dash: "--") { fields.append(("pages", escape(pages))) }
        fields.append(("doi", m.doi))
        if m.retracted { fields.append(("note", "Retracted")) }
        let body = fields.map { "  \($0.0) = {\($0.1)}" }.joined(separator: ",\n")
        return "@\(m.journal == nil ? "misc" : "article"){\(key(m)),\n\(body)\n}"
    }

    /// "chen2023heart": letters and digits a BibTeX key may have.
    static func key(_ m: PaperMetrics) -> String {
        let plain = { (s: String) in String(s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en")).filter { $0.isASCII && ($0.isLetter || $0.isNumber) }) }
        let skip: Set<String> = ["a", "an", "the", "on", "of", "in", "for", "and", "to", "is", "are"]
        let word = (m.title ?? "").split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map { plain(String($0)) }.first { $0.count > 1 && !skip.contains($0) } ?? ""
        let key = plain(m.everyAuthor.first.map { AuthorName($0).family } ?? "") + (m.year.map(String.init) ?? "") + word
        return key.isEmpty ? "paper" : key
    }

    private static func title(_ m: PaperMetrics) -> String? {
        guard let raw = m.title else { return nil }
        // OpenAlex keeps the publisher's markup in some titles.
        let t = raw.replacingOccurrences(of: #"</?[A-Za-z][^<>]*>"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: "&amp;", with: "&").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        let bare = t.hasSuffix(".") && !t.hasSuffix("..") ? String(t.dropLast()) : t
        return bare.isEmpty ? nil : bare
    }

    private static func pages(_ m: PaperMetrics, dash: String) -> String? {
        guard let first = m.firstPage else { return nil }
        guard let last = m.lastPage, last != first else { return first }
        return first + dash + last
    }

    private static func escape(_ s: String) -> String {
        s.reduce(into: "") { out, c in out += "&%$#_".contains(c) ? "\\\(c)" : c == "{" || c == "}" || c == "\\" ? "" : String(c) }
    }
}
