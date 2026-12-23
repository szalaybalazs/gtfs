//
//  Hungarian.swift
//  timetable
//
//  Hungarian endings on stop names and line numbers (T-86): "Nem éred el az 56-ost a Batthyány térnél". The twin of
//  shared/src/hungarian.ts, and hungarian.json is its copy: after changing any of them run app/parity/hungarian/run.sh.
//

import Foundation

struct Hungarian {
    /// Where (Albertfalván), to (Albertfalvára), from (Albertfalváról); reach: walking to the stop, not the place (az Albertfalva, a Batthyány tér megállóhoz)
    enum Case: Int { case at, to, from, reach }
    private enum Harmony { case back, front, round }
    private struct Lists: Decodable {
        struct Names: Decodable { let near: Set<String>, on: Set<String>, stop: Set<String>, `in`: Set<String> }
        struct Article: Decodable { let yes: Set<String>, no: Set<String>, noWords: Set<String> }
        let near: Set<String>, onWords: Set<String>, names: Names, article: Article, stems: [String: String], short: [String: String], streets: Set<String>, back: Set<String>, front: Set<String>
    }

    /// (without its list every name says "megállónál")
    static let shared = Hungarian(Bundle.main.url(forResource: "hungarian", withExtension: "json").flatMap { try? Data(contentsOf: $0) })

    private let lists: Lists
    init(_ data: Data?) {
        lists = data.flatMap { try? JSONDecoder().decode(Lists.self, from: $0) }
            ?? Lists(near: [], onWords: [], names: .init(near: [], on: [], stop: [], in: []), article: .init(yes: [], no: [], noWords: []), stems: [:], short: [:], streets: [], back: [], front: [])
    }

    private static let vowels = "aáeéiíoóöőuúüű"
    private func lastWord(_ s: String) -> String {
        s.lowercased().split(omittingEmptySubsequences: false) { $0.isWhitespace || $0 == "-" }.last.map(String.init) ?? ""
    }

    /// The last word's: its last vowel decides, but i and í leave it to the one before.
    private func harmony(_ name: String) -> Harmony {
        let word = lastWord(name)
        if lists.back.contains(word) || (letters(name) && (word.hasSuffix("h") || word.hasSuffix("k"))) { return .back }
        if lists.front.contains(word) { return .front }
        var last = true
        for c in word.reversed() {
            if "aáoóuú".contains(c) { return .back }
            if "öőüű".contains(c) { return last ? .round : .front }
            if "eé".contains(c) { return .front }
            if "ií".contains(c) { last = false }
        }
        return .front
    }

    /// "az" before a vowel as it is read aloud: egy, öt, ezer; the letters of MNB; ötödik for V.
    private func article(_ text: String) -> String {
        let digits = text.prefix { "0123456789".contains($0) }
        if let first = digits.first { return first == "5" || (first == "1" && (digits.count - 1) % 3 == 0) ? "az" : "a" }
        if let r = text.range(of: #"^[IVX]+\."#, options: .regularExpression) { return ["I.", "V."].contains(text[r]) ? "az" : "a" }
        if text.range(of: "^[B-DF-HJ-NP-TV-Z]+(?![A-ZÁÉÍÓÖŐÚÜŰa-záéíóöőúüű])", options: .regularExpression) != nil {
            return "FLMNRSXY".contains(text.first!) ? "az" : "a"
        }
        return text.lowercased().first.map { Self.vowels.contains($0) } == true ? "az" : "a"
    }

    /// Ends in letters said one by one, all consonants (MNB): the last one's name decides (há, ká).
    private func letters(_ s: String) -> Bool { s.range(of: #"(^|[\s-])[B-DF-HJ-NP-TV-Z]{2,}$"#, options: .regularExpression) != nil }

    /// Final a and e grow long before an ending: Astoria, Astoriánál.
    private func long(_ s: String) -> String { s.hasSuffix("a") ? s.dropLast() + "á" : s.hasSuffix("e") ? s.dropLast() + "é" : s }

    /// The name as it is said: no metro and HÉV letters, no brackets, "vá." in full.
    private func spoken(_ name: String) -> String {
        [(#"\s*(\([^)]*\)|\[[^\]]*\])"#, ""), (#"\s+[MH](\s*\+\s*[MH])*$"#, ""), (#"\s+vá\.$"#, " vasútállomás")]
            .reduce(name) { $0.replacingOccurrences(of: $1.0, with: $1.1, options: .regularExpression) }
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Places that take -on or -ban have no article (Csillaghegyen), the others do (a Batthyány térnél), but for those listed.
    private func hasArticle(_ s: String) -> Bool {
        let a = lists.article, n = lists.names
        return a.yes.contains(s) || (!a.no.contains(s) && !n.on.contains(s) && !n.in.contains(s) && !a.noWords.contains(lastWord(s)))
    }

    /// By its last word, unless the name itself is listed.
    private func byWord(_ s: String, _ words: Set<String>) -> Bool {
        let n = lists.names
        return !n.near.contains(s) && !n.stop.contains(s) && !n.in.contains(s) && !s.contains("/") && !s.contains(",") && words.contains(lastWord(s))
    }

    /// What -on goes on when the word changes: Sashalm-on, Irhás árk-on.
    private func stem(_ s: String) -> String {
        if let whole = lists.stems[s] { return whole }
        let word = s.split { $0.isWhitespace || $0 == "-" }.last.map(String.init) ?? ""
        return lists.stems[word].map { s.dropLast(word.count) + $0 } ?? s
    }

    /// A corner of two streets: Baross utca / Fóti út.
    private func corner(_ s: String) -> [String]? {
        let two = s.components(separatedBy: "/").map { $0.trimmingCharacters(in: .whitespaces) }
        return two.count == 2 && two.allSatisfy { !$0.contains(",") && lists.streets.contains(lastWord($0)) } ? two : nil
    }

    /// Without the landmark added to it (T-87), in any language: Szent Gellért tér - Műegyetem.
    func shortened(_ name: String) -> String { lists.short[spoken(name)] ?? name }
    static let shortKey = "short-names"

    /// "a Batthyány térnél", "Csillaghegyre", "a Gyömrői út 105. megállótól"
    func stop(_ name: String, _ form: Case, short: Bool = true) -> String {
        let full = spoken(name), s = short ? lists.short[full] ?? full : full
        if let two = corner(s) {
            return two.map { article($0) + " " + $0 }.joined(separator: " és ") + " " + ["sarkán", "sarkára", "sarkáról", "sarkához"][form.rawValue]
        }
        let h = harmony(s), back = h == .back, at = form == .reach ? 1 : form.rawValue, names = lists.names
        let the = hasArticle(s) ? article(s) + " " : ""
        // (a station is a stop already: a Déli pályaudvarhoz)
        if form == .reach, !["állomás", "megállóhely", "pályaudvar"].contains(where: s.lowercased().hasSuffix) {
            return article(s) + " " + s + " megállóhoz"
        }
        if names.on.contains(s) || byWord(s, lists.onWords) {
            if form == .at {
                if let c = s.lowercased().last, Self.vowels.contains(c) { return the + long(s) + "n" }
                return the + stem(s) + (back ? "on" : h == .round ? "ön" : "en")
            }
            return the + long(s) + (at == 1 ? (back ? "ra" : "re") : back ? "ról" : "ről")
        }
        if names.in.contains(s) { return the + long(s) + (back ? ["ban", "ba", "ból"] : ["ben", "be", "ből"])[at] }
        if names.near.contains(s) || byWord(s, lists.near) {
            return the + (letters(s) ? s + "-" : long(s)) + (back ? ["nál", "hoz", "tól"] : ["nél", h == .round ? "höz" : "hez", "től"])[at]
        }
        return the + s + " " + ["megállónál", "megállóhoz", "megállótól"][at]
    }

    /// A line as the object: "az 56-ost", "az M2-est", "a 164B-t"; "a Mátra járatot" for a name.
    func line(_ line: String) -> String {
        guard line.range(of: #"^([A-Z]{1,2}|[0-9]+-)?[0-9]+[A-Z]?$"#, options: .regularExpression) != nil else { return "\(article(line)) \(line) járatot" }
        let end: String
        if let c = line.last, c.isLetter { end = "FLMNRSXY".contains(c) ? "et" : "t" } else {
            let zeros = line.reversed().prefix { $0 == "0" }.count
            let digit = line.dropLast(zeros).last?.wholeNumberValue ?? 0
            end = switch zeros {
            case 0: ["", "est", "est", "ast", "est", "öst", "ost", "est", "ast", "est"][digit]
            case 1: ["", "est", "ast", "ast", "est", "est", "ast", "est", "ast", "est"][digit]
            case 2: "ast"
            default: "est"
            }
        }
        return "\(article(line)) \(line)-\(end)"
    }
}
