//
//  LastAnswers.swift
//  timetable
//
//  The API's last answers (a trip, other operators' departures), shown while the next one is on its way: a page opened again
//  starts from what was last known, not from the timetable. Held in memory, written out when the app goes to the background
//  (iOS may end it there). The realtime deltas have the same in ScheduleStore.
//

import Foundation

actor LastAnswers {
    static let shared = LastAnswers()

    /// Live times older than this say too little: the timetable then
    static let keepSeconds: TimeInterval = 600
    private static let most = 40

    private struct Entry: Codable { let at: Foundation.Date; let data: Data }
    private let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("last-answers.plist")
    private var entries: [String: Entry] = [:]
    private var loaded = false

    func save<T: Encodable>(_ value: T, _ key: String) {
        load()
        guard let d = try? JSONEncoder().encode(value) else { return }
        entries[key] = Entry(at: Foundation.Date(), data: d)
        if entries.count > Self.most, let oldest = entries.min(by: { $0.value.at < $1.value.at })?.key { entries[oldest] = nil }
    }

    func last<T: Decodable>(_ key: String, as type: T.Type = T.self) -> T? {
        load()
        guard let e = entries[key], Foundation.Date().timeIntervalSince(e.at) <= Self.keepSeconds else { return nil }
        return try? JSONDecoder().decode(type, from: e.data)
    }

    func store() {
        guard loaded else { return }
        entries = entries.filter { Foundation.Date().timeIntervalSince($0.value.at) <= Self.keepSeconds }
        try? PropertyListEncoder().encode(entries).write(to: file, options: .atomic)
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        if let d = try? Data(contentsOf: file), let e = try? PropertyListDecoder().decode([String: Entry].self, from: d) { entries = e }
    }
}
