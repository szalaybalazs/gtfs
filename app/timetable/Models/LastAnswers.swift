//
//  LastAnswers.swift
//  timetable
//
//  The API's last answers (a trip, other operators' departures), shown while the next one is on its way: a page opened again
//  starts from what was last known, not from the timetable. In memory only, as the realtime deltas in ScheduleStore are:
//  swiping the app away clears live times, and iOS doesn't tell an app whether the owner or the system ended it.
//

import Foundation

actor LastAnswers {
    static let shared = LastAnswers()

    /// Live times older than this say too little: the timetable then
    static let keepSeconds: TimeInterval = 600
    private static let most = 40

    private var entries: [String: (at: Foundation.Date, value: any Sendable)] = [:]

    func save<T: Sendable>(_ value: T, _ key: String) {
        entries[key] = (Foundation.Date(), value)
        if entries.count > Self.most, let oldest = entries.min(by: { $0.value.at < $1.value.at })?.key { entries[oldest] = nil }
    }

    func last<T: Sendable>(_ key: String, as type: T.Type = T.self) -> T? {
        guard let e = entries[key], Foundation.Date().timeIntervalSince(e.at) <= Self.keepSeconds else { return nil }
        return e.value as? T
    }
}
