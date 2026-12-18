//
//  ScheduleFiles.swift
//  timetable
//
//  Where the offline schedule's files are, and what the app (ScheduleStore) and its widgets (StoredDepartures) share of reading
//  them. They are in the App Group's container: only the app writes there.
//

import Foundation
import OSLog

struct ScheduleManifest: Codable {
    struct Ref: Codable { let key: String }
    let format: Int
    let version: String
    let builtAt: String
    /// The timetable itself, one self-contained file per pack: bkk (BKK + HÉV), rail, volan (around Budapest)
    let packs: [String: Ref]
    let stations: Ref
    /// Line shapes for the map
    let lines: Ref?
    /// The same for Volán buses: big, so loaded only when the map draws them
    let regionalLines: Ref?
    /// Walking metres between nearby stops, for the planner (absent: walks are estimated)
    let walks: Ref?
    /// Metro exits, for the planner (absent: every stop is a point)
    let exits: Ref?
    /// The Routes page's lines with descriptions and marks (absent: asked from the API)
    let routes: Ref?

    /// In a fixed order: the planner's ties depend on it
    var packFiles: [String] { packs.keys.sorted().map { packs[$0]!.key } }
    var files: [String] { [stations.key] + (lines.map { [$0.key] } ?? []) + (walks.map { [$0.key] } ?? []) + (exits.map { [$0.key] } ?? []) + (routes.map { [$0.key] } ?? []) + packFiles }
}

enum ScheduleFiles {
    static let directory: URL = (FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SharedDefaults.groupId)
        ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]).appendingPathComponent("schedule", isDirectory: true)
    static var manifestURL: URL { directory.appendingPathComponent("manifest.json") }
    static func url(_ key: String) -> URL { directory.appendingPathComponent(key.replacingOccurrences(of: "/", with: "_")) }

    /// The stored version; nil when there is none in the format this app reads.
    static func manifest() -> ScheduleManifest? {
        guard let d = try? Data(contentsOf: manifestURL), let m = try? JSONDecoder().decode(ScheduleManifest.self, from: d),
              m.format == ScheduleFormat.version else { return nil }
        return m
    }

    static func data(_ key: String) -> Data? { try? Data(contentsOf: url(key), options: .mappedIfSafe) }

    /// When the app last knew the stored version to be the server's current one.
    static var checked: Date? {
        get { SharedDefaults.suite.object(forKey: "schedule.checked") as? Date }
        set { SharedDefaults.suite.set(newValue, forKey: "schedule.checked") }
    }

    /// Where /schedule and /realtime live: the API's origin. A `scheduleURL` user default overrides it (development).
    static var origin: URL {
        if let s = UserDefaults.standard.string(forKey: "scheduleURL"), let u = URL(string: s) { return u }
        var c = URLComponents(url: Network.apiURL, resolvingAgainstBaseURL: false)!
        c.path = ""; c.query = nil
        return c.url!
    }

    // MARK: /realtime

    /// Short limits: a stalled /realtime request is dropped and retried
    private static let realtimeSession = shortSession(5)
    private static let freshSession = shortSession(8)
    private static let log = Logger(subsystem: "BudapestGONE", category: "realtime")

    private static func shortSession(_ seconds: TimeInterval) -> URLSession {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = seconds
        config.timeoutIntervalForResource = seconds
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }

    /// One /realtime request, logged. Nil when it failed or had no data.
    static func fetchRealtime(_ stopIds: [String], fresh: Bool = false) async -> ScheduleRealtime? {
        var c = URLComponents(url: origin.appendingPathComponent("realtime"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "stops", value: stopIds.joined(separator: ","))] + (fresh ? [URLQueryItem(name: "fresh", value: "1")] : [])
        guard let url = c.url else { return nil }
        let start = Foundation.Date()
        var status = 0, failure = ""
        var result: ScheduleRealtime?
        do {
            // A forced answer may wait 5 s for BKK on the server
            let (d, resp) = try await (fresh ? freshSession : realtimeSession).data(from: url)
            status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if status == 200 {
                result = ScheduleRealtime(json: d)
                if result == nil { failure = "no data" }
            }
        } catch {
            failure = "error \((error as NSError).code)"
        }
        let ms = Int(Foundation.Date().timeIntervalSince(start) * 1000)
        let age = result.map { Int(Foundation.Date().timeIntervalSince1970) - $0.at } ?? -1
        log.notice("realtime stops=\(stopIds.count, privacy: .public) ms=\(ms, privacy: .public) status=\(status, privacy: .public) rows=\(result?.updates.count ?? -1, privacy: .public) age=\(age, privacy: .public) fresh=\(fresh, privacy: .public) \(failure, privacy: .public)")
        return result
    }
}
