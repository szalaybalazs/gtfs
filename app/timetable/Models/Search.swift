//
//  Search.swift
//  timetable
//
//  Stop search as on the web (shared/src/search.ts and usage.ts; keep them in step): accents and case ignored, whole
//  words before parts of them, a missing letter forgiven, and what you open often first.
//

import Foundation

enum Search {
    /// A name or a query made comparable: lower case, accents off, anything but a-z and 0-9 a single space
    /// ("Széll Kálmán tér M" -> "szell kalman ter m"). Plain ASCII, so it is kept as bytes.
    struct Text: Sendable {
        let full: [UInt8]
        let words: [ArraySlice<UInt8>]
        /// Without the spaces, for the missing-letter match
        let packed: [UInt8]

        init(_ s: String) {
            full = Array(Search.normalise(s).utf8)
            words = full.split(separator: 32)
            packed = full.filter { $0 != 32 }
        }

        var isEmpty: Bool { full.isEmpty }
    }

    static func normalise(_ s: String) -> String {
        let plain = String(String.UnicodeScalarView(s.decomposedStringWithCanonicalMapping.unicodeScalars.filter { !(0x300...0x36F).contains($0.value) })).lowercased()
        var out = String.UnicodeScalarView()
        var gap = false
        for u in plain.unicodeScalars {
            if (97...122).contains(u.value) || (48...57).contains(u.value) {
                if gap, !out.isEmpty { out.append(" ") }
                gap = false
                out.append(u)
            } else {
                gap = true
            }
        }
        return String(out)
    }

    private static func contains(_ hay: [UInt8], _ needle: ArraySlice<UInt8>) -> Bool {
        guard needle.count <= hay.count, let first = needle.first else { return needle.isEmpty }
        for i in 0...(hay.count - needle.count) where hay[i] == first && hay[i..<(i + needle.count)].elementsEqual(needle) { return true }
        return false
    }

    /// Every character of `needle` appears in order in `hay`.
    private static func subsequence(_ needle: [UInt8], _ hay: [UInt8]) -> Bool {
        var i = 0
        for c in hay where i < needle.count && c == needle[i] { i += 1 }
        return i == needle.count
    }

    /// 0 = no match; higher is better (the web's numbers).
    static func score(_ q: Text, _ t: Text) -> Int {
        if q.isEmpty { return 1 }
        if t.full == q.full { return 100 }
        if t.full.starts(with: q.full) { return 80 }
        if q.words.allSatisfy({ token in t.words.contains { $0.starts(with: token) } }) { return 60 }
        if contains(t.full, q.full[...]) { return 40 }
        if q.words.allSatisfy({ contains(t.full, $0) }) { return 30 }
        if q.packed.count >= 3, subsequence(q.packed, t.packed) { return 10 }
        return 0
    }
}

/// What this user opens, for ranking search results ("frecency": how often, weighted by how recently). Kept on the device
/// only, under the web's key and in its shape.
enum Usage {
    /// `last`: milliseconds since 1970, as the web writes it
    struct Entry: Codable { var n: Int; var last: Double }

    private static let key = "usage-v1"
    private static let halfLifeDays = 14.0
    private static let maxEntries = 300

    static func load() -> [String: Entry] {
        UserDefaults.standard.string(forKey: key).flatMap { try? JSONDecoder().decode([String: Entry].self, from: Data($0.utf8)) } ?? [:]
    }

    /// Record that the user opened something, e.g. `station:F02600`.
    static func recordVisit(_ id: String) {
        var store = load()
        let now = Date().timeIntervalSince1970 * 1000
        var e = store[id] ?? Entry(n: 0, last: 0)
        // At most one visit per 10 minutes, so coming back to a page doesn't inflate it
        if now - e.last > 10 * 60_000 { e.n += 1 }
        e.last = now
        store[id] = e
        if store.count > maxEntries {
            for k in store.keys.sorted(by: { store[$0]!.last < store[$1]!.last }).prefix(store.count - maxEntries) { store[k] = nil }
        }
        if let data = try? JSONEncoder().encode(store) { UserDefaults.standard.set(String(decoding: data, as: UTF8.self), forKey: key) }
    }

    /// 0 for never opened; grows with visits, halves every two weeks without one.
    static func frecency(_ e: Entry, now: Date = Date()) -> Double {
        let days = (now.timeIntervalSince1970 * 1000 - e.last) / 86_400_000
        return Double(e.n) * pow(0.5, days / halfLifeDays)
    }

    /// What a text match's score gains for each thing opened before (`kind`: "station"), by its id.
    static func boosts(_ kind: String) -> [String: Double] {
        let prefix = kind + ":"
        var out: [String: Double] = [:]
        for (k, e) in load() where k.hasPrefix(prefix) { out[String(k.dropFirst(prefix.count))] = 20 * log2(1 + frecency(e)) }
        return out
    }
}
