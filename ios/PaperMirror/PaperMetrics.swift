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

    init(doi: String) { self.doi = doi }

    init?(_ d: [String: Any]) {
        guard let doi = d["doi"] as? String else { return nil }
        self.doi = doi
        title = d["title"] as? String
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
    }

    var dict: [String: Any] {
        var d: [String: Any] = ["doi": doi, "retracted": retracted, "fetched": fetched.timeIntervalSince1970]
        d["title"] = title
        d["journal"] = journal
        d["sourceID"] = sourceID
        d["year"] = year
        d["citations"] = citations
        d["fwci"] = fwci
        d["journalMean"] = journalMean
        d["journalH"] = journalH
        d["openAccess"] = openAccess
        return d
    }

    /// Under a title in the library, the numbers first (a narrow cover cuts the end off): "被引 45 · IF 12.1 · 2023 · Radiology".
    func line(note: JournalNote?) -> String {
        var parts: [String] = []
        if let citations { parts.append(String(localized: "被引 \(citations)")) }
        if let note, !note.impactFactor.isEmpty { parts.append("IF \(note.impactFactor)") }
        if let note, !note.quartile.isEmpty { parts.append(note.quartile) }
        if let year { parts.append(String(year)) }
        if let journal { parts.append(journal) }
        return parts.joined(separator: " · ")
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
        return URL(string: "https://api.openalex.org/works/doi:\(path)?select=doi,title,publication_year,cited_by_count,fwci,is_retracted,open_access,primary_location")
    }

    static func sourceURL(id: String) -> URL? {
        guard id.range(of: #"^S\d+$"#, options: .regularExpression) != nil else { return nil }
        return URL(string: "https://api.openalex.org/sources/\(id)?select=display_name,summary_stats")
    }

    static func work(_ data: Data, doi: String) -> PaperMetrics? {
        guard let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        var m = PaperMetrics(doi: doi)
        m.title = j["title"] as? String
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

    private static func get(_ url: URL, _ session: URLSession) async throws -> Data {
        guard let (data, response) = try? await session.data(for: URLRequest(url: url, timeoutInterval: 20)) else { throw MetricsError.network }
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200: return data
        case 404: throw MetricsError.notFound
        case 429: throw MetricsError.busy
        default: throw MetricsError.network
        }
    }
}
