//
//  main.swift
//  The app's schedule decoder and engine on the cases server/scripts/dump-engine-cases.ts wrote: prints every answer in the
//  form of that folder's expected.txt (stdout) and the time taken (stderr). run.sh compiles, runs and compares.
//

import Foundation

guard CommandLine.arguments.count > 1 else {
    FileHandle.standardError.write(Data("usage: engine-parity <cases folder>\n".utf8))
    exit(2)
}
let folder = URL(fileURLWithPath: CommandLine.arguments[1])
func file(_ name: String) -> Data { try! Data(contentsOf: folder.appendingPathComponent(name)) }
func millis() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }

let doc = try! JSONSerialization.jsonObject(with: file("cases.json")) as! [String: Any]
var tables = ScheduleTables()
let decodeStart = millis()
for pack in doc["packs"] as! [String] { try! ScheduleDecoder.decodePack(file("\(pack).pack"), into: &tables) }
let data = ScheduleData(version: "local", builtAt: nil, tables: tables)
let book = RouteBook(meta: tables.meta, scheduleRouteIds: tables.routes.map(\.routeId))
let decodeMs = millis() - decodeStart
let stopNames = doc["stopNames"] as! [String: String]
let realtime = (doc["realtime"] as! [Any]).map { ScheduleRealtime(json: try! JSONSerialization.data(withJSONObject: $0))! }

func s(_ x: String?) -> String { x ?? "~" }
func s(_ x: Int?) -> String { x.map(String.init) ?? "~" }
func s(_ x: Bool) -> String { x ? "1" : "0" }
func ms(_ d: Date) -> String { String(Int((d.timeIntervalSince1970 * 1000).rounded())) }
func date(_ x: Any?) -> Date? { (x as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) } }

/// FNV-1a over numbers and UTF-16 code units, as the script's
struct Hash {
    var h: UInt32 = 0x811c9dc5
    mutating func int(_ v: Int) { h = (h ^ UInt32(truncatingIfNeeded: v)) &* 16777619 }
    mutating func str(_ v: String?) {
        guard let v else { return int(-1) }
        let units = Array(v.utf16)
        int(units.count)
        for u in units { int(Int(u)) }
    }
}

var lines: [String] = []

// The decoders: the service days, then every route's patterns, runs and every trip's times at every stop
var cal = Hash()
for svc in data.calendar.masks.indices {
    for k in -1...(data.calendar.masks[svc].count * 8) { cal.int(data.calendar.runs(svc, on: data.calendar.base + k) ? 1 : 0) }
}
lines.append("C\t\(data.calendar.base)\t\(data.calendar.masks.count)\t\(data.lookBackDays)\t\(data.stops.count)\t\(cal.h)")
for route in tables.routes {
    var h = Hash()
    for p in route.patterns {
        for v in [p.direction, p.wheelchair, p.bikes, p.stops.count] { h.int(v) }
        h.str(route.string(p.headsign))
        for k in p.stops.indices {
            h.str(data.stops[Int(p.stops[k])])
            h.int(Int(p.flags[k]))
            h.str(route.string(Int(p.stopHeadsigns[k])))
        }
    }
    route.ensureTrips()
    let ids = route.tripIds()
    for p in route.patterns.indices {
        h.int(route.byPattern[p].count)
        if !route.byPattern[p].isEmpty { h.int(Int(route.byPattern[p].lowerBound)) }
        // What the scan goes by: a pattern's runs (one service each, sorted by start), the latest departure per stop position
        h.int(route.patternRuns[p].lowerBound)
        h.int(route.patternRuns[p].upperBound)
    }
    for v in route.runFirst { h.int(Int(v)) }
    for v in route.maxDep { h.int(Int(v)) }
    for t in route.tripStart.indices {
        h.str(ids[t])
        let start = Int(route.tripStart[t])
        for v in [Int(route.tripPattern[t]), Int(route.tripService[t]), start] { h.int(v) }
        let arr = route.arr[Int(route.tripProfile[t])], dep = route.dep[Int(route.tripProfile[t])]
        h.int(dep.count)
        for k in dep.indices {
            h.int(start + Int(arr[k]))
            h.int(start + Int(dep[k]))
        }
    }
    lines.append("R\t\(route.routeId)\t\(route.patterns.count)\t\(route.tripStart.count)\t\(h.h)")
}

func departureLine(_ d: Departure) -> String {
    [d.tripId, d.serviceDate, d.stopId, s(d.route?.routeId), s(d.route?.shortName), s(d.route?.color), s(d.route?.textColor), s(d.route?.type),
     s(d.headsign), s(d.terminates), s(d.frontDoor), s(d.onRequest), ms(d.arrival), ms(d.departure), s(d.arrivalDelay), s(d.departureDelay),
     s(d.realtime), s(d.wheelchairAccessible), s(d.bikesAllowed)].joined(separator: "|")
}

var spent: [String: Double] = [:], count: [String: Int] = [:]
for (i, c) in (doc["cases"] as! [[String: Any]]).enumerated() {
    let kind = c["kind"] as! String
    let rt = (c["rt"] as? Int).map { realtime[$0] } ?? .empty
    let start = millis()
    var line: String
    switch kind {
    case "departures":
        let q = c["q"] as! [String: Any]
        let request = DeparturesRequest(stopIds: q["stopIds"] as! [String], routeIds: q["routeIds"] as? [String], limit: q["limit"] as! Int,
                                        after: date(q["after"]), arrivals: q["arrivals"] as? Bool ?? false, perLine: q["perLine"] as? Int,
                                        hours: q["hours"] as? Int, atLeast: q["atLeast"] as? Int)
        let answer = ScheduleEngine.departures(data, book: book, rt: rt, request: request, now: date(q["now"]) ?? request.after!, stopName: { stopNames[$0] })
        line = ([String(answer.count)] + answer.map(departureLine)).joined(separator: "\t")
    case "last":
        let answer = ScheduleEngine.lastDeparture(data, book: book, rt: rt, stopIds: c["stopIds"] as! [String], routeIds: c["routeIds"] as? [String], now: date(c["now"])!)
        line = answer.map(ms) ?? "~"
    default:
        let answer = ScheduleEngine.timetable(data, book: book, stopId: c["stopId"] as! String, routeId: c["routeId"] as! String, days: c["days"] as! [Int])
        line = ([String(answer.count)] + answer.map { [$0.tripId, $0.serviceDate, ms($0.departure), s($0.headsign), s($0.accessible)].joined(separator: "|") }).joined(separator: "\t")
    }
    spent[kind, default: 0] += millis() - start
    count[kind, default: 0] += 1
    lines.append("\(kind.prefix(1).uppercased())\(i)\t\(line)")
}

FileHandle.standardOutput.write(Data((lines.joined(separator: "\n") + "\n").utf8))
let per = ["departures", "last", "timetable"].map { "\(count[$0] ?? 0) \($0) \(String(format: "%.3f", (spent[$0] ?? 0) / Double(max(1, count[$0] ?? 0)))) ms each" }
FileHandle.standardError.write(Data("swift: \(tables.routes.count) routes decoded in \(Int(decodeMs)) ms; \(per.joined(separator: ", "))\n".utf8))
