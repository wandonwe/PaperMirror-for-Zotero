// iOS polish: what is known about a paper beyond its file — journal, year,
// citations — looked up by its DOI at OpenAlex (open data, no account). Only
// the DOI leaves the device, and only when the reader asks (or has turned the
// automatic lookup on). The Journal Impact Factor belongs to Clarivate and
// cannot be shown without a licence: the open two-year mean is shown under its
// own name, and the reader can note the journal's IF and quartile, once per journal.
import Foundation
import PDFKit

struct PaperMetrics: Equatable {
    var doi: String
    var title: String?
    /// iOS library: the first two authors, and how many there are.
    var authors: [String] = []
    var authorCount = 0
    /// 0.2: all of them (a hundred at most) and where in the journal, for a reference; nil in a record kept before.
    var allAuthors: [String]?
    var volume: String?
    var issue: String?
    var firstPage: String?
    var lastPage: String?
    var everyAuthor: [String] { allAuthors ?? authors }
    var journal: String?
    var sourceID: String?
    var year: Int?
    var citations: Int?
    /// Field-weighted citation impact: 1 is the world average for the field, year and type.
    var fwci: Double?
    /// The journal's citations per paper over two years, from OpenAlex. Not the Journal Impact Factor.
    var journalMean: Double?
    var journalH: Int?
    var openAccess: Bool?
    var retracted = false
    var fetched = Date()
    /// iOS audit: the record's title stands at the head of the paper's first page, or the reader said it is this paper.
    var printed = false
    var confirmed = false

    init(doi: String) { self.doi = doi }

    init?(_ d: [String: Any]) {
        guard let doi = d["doi"] as? String else { return nil }
        self.doi = doi
        title = d["title"] as? String
        authors = d["authors"] as? [String] ?? []
        authorCount = d["authorCount"] as? Int ?? authors.count
        allAuthors = d["allAuthors"] as? [String]
        volume = d["volume"] as? String
        issue = d["issue"] as? String
        firstPage = d["firstPage"] as? String
        lastPage = d["lastPage"] as? String
        journal = d["journal"] as? String
        sourceID = d["sourceID"] as? String
        year = d["year"] as? Int
        citations = d["citations"] as? Int
        fwci = d["fwci"] as? Double
        journalMean = d["journalMean"] as? Double
        journalH = d["journalH"] as? Int
        openAccess = d["openAccess"] as? Bool
        retracted = d["retracted"] as? Bool ?? false
        fetched = Date(timeIntervalSince1970: d["fetched"] as? Double ?? 0)
        printed = d["printed"] as? Bool ?? false
        confirmed = d["confirmed"] as? Bool ?? false
    }

    var dict: [String: Any] {
        var d: [String: Any] = ["doi": doi, "retracted": retracted, "fetched": fetched.timeIntervalSince1970]
        d["title"] = title
        if !authors.isEmpty {
            d["authors"] = authors
            d["authorCount"] = authorCount
        }
        d["allAuthors"] = allAuthors
        d["volume"] = volume
        d["issue"] = issue
        d["firstPage"] = firstPage
        d["lastPage"] = lastPage
        d["journal"] = journal
        d["sourceID"] = sourceID
        d["year"] = year
        d["citations"] = citations
        d["fwci"] = fwci
        d["journalMean"] = journalMean
        d["journalH"] = journalH
        d["openAccess"] = openAccess
        if printed { d["printed"] = true }
        if confirmed { d["confirmed"] = true }
        return d
    }

    /// "Li Chen 等", "A, B", or nothing.
    var byline: String? {
        guard let first = authors.first else { return nil }
        if authorCount > 2 { return String(localized: "\(first) 等") }
        return authors.joined(separator: ", ")
    }

    /// "Chen 等", "Chen, Lee": the family names (the last word; a Chinese name whole), for a narrow line.
    var shortByline: String? {
        let names = authors.map { name in
            name.unicodeScalars.contains { $0.value > 0x2E80 } ? name : name.split(separator: " ").last.map(String.init) ?? name
        }
        guard let first = names.first else { return nil }
        if authorCount > 2 { return String(localized: "\(first) 等") }
        return names.joined(separator: ", ")
    }

    /// Under a title in the library, after the authors and the journal: "2023 · 被引 45 · IF 12.1".
    func numbers(note: JournalNote?) -> String? {
        var parts = [year.map(String.init)].compactMap { $0 }
        if let citations { parts.append(String(localized: "被引 \(citations)")) }
        if let note, !note.impactFactor.isEmpty { parts.append("IF \(note.impactFactor)") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// iOS audit: whether a record found by a DOI is about the paper it was found for. The DOI may be a reference's;
/// until the titles agree (or the reader says so) nothing of the record — a retraction above all — is said of the paper.
enum RecordMatch: Equatable {
    case same, unsure, other

    init(_ m: PaperMetrics, title: String?) {
        if m.confirmed || m.printed { self = .same; return }
        guard let title, let found = m.title else { self = .unsure; return }
        let likeness = Self.likeness(title, found)
        self = likeness >= 0.7 ? .same : likeness < 0.4 ? .other : .unsure
    }

    /// Letters and digits only (Chinese too), so spaces, case, hyphenation and ligatures do not matter.
    static func plain(_ s: String) -> String {
        String(String.UnicodeScalarView(s.precomposedStringWithCompatibilityMapping.lowercased().unicodeScalars.filter(CharacterSet.alphanumerics.contains)))
    }

    /// How much two titles share, 0 to 1, by pairs of letters: it needs no spaces between words.
    static func likeness(_ a: String, _ b: String) -> Double {
        let pairs = { (s: String) -> [String: Int] in
            let c = Array(plain(s))
            return c.count < 2 ? [:] : Dictionary(zip(c, c.dropFirst()).map { ("\($0)\($1)", 1) }, uniquingKeysWith: +)
        }
        let x = pairs(a), y = pairs(b), all = x.values.reduce(0, +) + y.values.reduce(0, +)
        guard all > 0 else { return 0 }
        return 2 * Double(x.reduce(0) { $0 + min($1.value, y[$1.key] ?? 0) }) / Double(all)
    }

    /// The title stands near the top of the first page (a reference's would be further down).
    static func isPrinted(_ title: String?, onFirstPage text: String) -> Bool {
        guard let title, case let t = plain(title), t.count >= (t.unicodeScalars.contains { $0.value > 0x2E80 } ? 6 : 16) else { return false }
        return plain(String(text.prefix(1500))).contains(t)
    }
}

/// What the reader noted about a journal.
struct JournalNote: Equatable {
    var impactFactor = ""
    var quartile = ""
    var isEmpty: Bool { impactFactor.isEmpty && quartile.isEmpty }
}

/// The DOI printed on a paper (its properties, then its first two pages); an arXiv number counts as one.
enum DOIFinder {
    private static let doi = try! NSRegularExpression(pattern: #"\b10\.\d{4,9}/[-._;()/:A-Za-z0-9<>]+"#)
    private static let arxiv = try! NSRegularExpression(pattern: #"arXiv:\s?(\d{4}\.\d{4,5})"#, options: .caseInsensitive)

    static func find(in text: String) -> String? {
        let all = NSRange(text.startIndex..., in: text)
        let found = doi.matches(in: text, range: all).compactMap { Range($0.range, in: text) }
        // The paper's own is printed after "doi"; one without it may be a reference's.
        let own = found.first { text[..<$0.lowerBound].suffix(20).lowercased().contains("doi") } ?? found.first
        if let own { return clean(String(text[own])) }
        if let m = arxiv.firstMatch(in: text, range: all), let r = Range(m.range(at: 1), in: text) { return "10.48550/arXiv.\(text[r])" }
        return nil
    }

    /// Without what the sentence around it added: a full stop, a closing bracket never opened.
    static func clean(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        for prefix in ["https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/", "doi.org/", "doi:"] where s.lowercased().hasPrefix(prefix) {
            s = String(s.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
        }
        while let last = s.last {
            if ".,;:".contains(last) { s.removeLast() }
            else if last == ")", s.filter({ $0 == ")" }).count > s.filter({ $0 == "(" }).count { s.removeLast() }
            else { break }
        }
        return s.range(of: #"^10\.\d{4,9}/\S+$"#, options: .regularExpression) == nil ? nil : s
    }

    static func firstPage(_ file: URL) -> String { PDFDocument(url: file)?.page(at: 0)?.string ?? "" }

    static func find(file: URL) -> String? {
        guard let pdf = PDFDocument(url: file) else { return nil }
        for value in (pdf.documentAttributes ?? [:]).values {
            if let text = value as? String, let found = find(in: text) { return found }
        }
        for i in 0..<min(2, pdf.pageCount) {
            if let text = pdf.page(at: i)?.string, let found = find(in: text) { return found }
        }
        return nil
    }
}

enum MetricsError: Error, Equatable {
    case noDOI, notFound, busy, network

    var message: String {
        switch self {
        case .noDOI: return String(localized: "没在论文里找到 DOI，可以手动填写")
        case .notFound: return String(localized: "OpenAlex 没有收录这个 DOI")
        case .busy: return String(localized: "查询太频繁，请稍后再试")
        case .network: return String(localized: "没能连上 OpenAlex")
        }
    }
}

/// The two single-record requests of the OpenAlex API: the paper, then its journal.
enum OpenAlex {
    static func workURL(doi: String) -> URL? {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: ";")
        guard let path = doi.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "https://api.openalex.org/works/doi:\(path)?select=doi,title,publication_year,cited_by_count,fwci,is_retracted,open_access,primary_location,authorships,biblio")
    }

    static func sourceURL(id: String) -> URL? {
        guard id.range(of: #"^S\d+$"#, options: .regularExpression) != nil else { return nil }
        return URL(string: "https://api.openalex.org/sources/\(id)?select=display_name,summary_stats")
    }

    static func work(_ data: Data, doi: String) -> PaperMetrics? {
        guard let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        var m = PaperMetrics(doi: doi)
        m.title = j["title"] as? String
        let names = (j["authorships"] as? [[String: Any]] ?? []).compactMap { ($0["author"] as? [String: Any])?["display_name"] as? String }
        m.authors = Array(names.prefix(2))
        m.authorCount = names.count
        m.allAuthors = Array(names.prefix(100))
        if let place = j["biblio"] as? [String: Any] {
            let text = { (key: String) in (place[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
            (m.volume, m.issue, m.firstPage, m.lastPage) = (text("volume"), text("issue"), text("first_page"), text("last_page"))
        }
        m.year = j["publication_year"] as? Int
        m.citations = j["cited_by_count"] as? Int
        m.fwci = (j["fwci"] as? NSNumber)?.doubleValue
        m.retracted = j["is_retracted"] as? Bool ?? false
        m.openAccess = (j["open_access"] as? [String: Any])?["is_oa"] as? Bool
        if let source = (j["primary_location"] as? [String: Any])?["source"] as? [String: Any] {
            m.journal = source["display_name"] as? String
            m.sourceID = (source["id"] as? String).flatMap { $0.split(separator: "/").last.map(String.init) }
        }
        return m
    }

    static func addSource(_ data: Data, to m: inout PaperMetrics) {
        guard let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let stats = j["summary_stats"] as? [String: Any] else { return }
        m.journalMean = (stats["2yr_mean_citedness"] as? NSNumber)?.doubleValue
        m.journalH = (stats["h_index"] as? NSNumber)?.intValue
    }

    static func fetch(doi: String, session: URLSession = .shared) async throws -> PaperMetrics {
        guard let url = workURL(doi: doi) else { throw MetricsError.noDOI }
        guard var m = work(try await get(url, session), doi: doi) else { throw MetricsError.network }
        // The journal's numbers are an extra: without them the paper's own still count.
        if let id = m.sourceID, let url = sourceURL(id: id), let data = try? await get(url, session) { addSource(data, to: &m) }
        return m
    }

    /// Who asks, as OpenAlex would have it: the app, its version and where to find it; nothing of the reader.
    static let agent = "DuoLeaf/\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0") (https://github.com/wandonwe)"

    private static func get(_ url: URL, _ session: URLSession) async throws -> Data {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue(agent, forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await session.data(for: request) else { throw MetricsError.network }
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200: return data
        case 404: throw MetricsError.notFound
        case 429: throw MetricsError.busy
        default: throw MetricsError.network
        }
    }
}
