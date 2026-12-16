//
//  main.swift
//  The app's line directions and trips (ScheduleRoutes.swift) on the cases server/scripts/dump-route-cases.ts wrote, printed in
//  the form of that folder's expected.txt. run.sh compiles, runs and compares.
//

import Foundation

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
func file(_ name: String) -> Data { try! Data(contentsOf: folder.appendingPathComponent(name)) }
let doc = try! JSONSerialization.jsonObject(with: file("cases.json")) as! [String: Any]
var tables = ScheduleTables()
for pack in doc["packs"] as! [String] { try! ScheduleDecoder.decodePack(file("\(pack).pack"), into: &tables) }
let data = ScheduleData(version: "local", builtAt: nil, tables: tables)
let book = RouteBook(meta: tables.meta, scheduleRouteIds: tables.routes.map(\.routeId))
let places = (doc["places"] as! [String: [Any]]).mapValues { StopPlace(name: $0[0] as! String, stationId: nil, lat: ($0[1] as! NSNumber).doubleValue, lon: ($0[2] as! NSNumber).doubleValue) }
let now = Date(timeIntervalSince1970: (doc["now"] as! NSNumber).doubleValue)

var lines: [String] = [], slowest = 0.0
for id in doc["lines"] as! [String] {
    let start = DispatchTime.now().uptimeNanoseconds
    let dirs = ScheduleEngine.directions(data, book: book, routeId: id, now: now) { places[$0] }
    slowest = max(slowest, Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6)
    lines.append((["L\t\(id)"] + dirs.map { "\($0.directionId)|\($0.headsign)|\($0.headsigns.joined(separator: ";"))|\($0.stops.joined(separator: ","))" }).joined(separator: "\t"))
}
for (i, t) in (doc["trips"] as! [[String]]).enumerated() {
    // With the line, and (every third) without it: the ways a page asks
    guard let trip = ScheduleEngine.trip(data, book: book, rt: .empty, tripId: t[0], serviceDate: t[1], routeId: i % 3 == 2 ? nil : t[2], stopId: nil) else { lines.append("T\t\(t[0])\t\(t[1])\tnone"); continue }
    lines.append((["T\t\(t[0])\t\(t[1])\t\(trip.headsign ?? "null")"] + trip.calls.map { "\($0.stopId)|\(Int($0.arrival))|\(Int($0.departure))" }).joined(separator: "\t"))
}
FileHandle.standardOutput.write(Data((lines.joined(separator: "\n") + "\n").utf8))
FileHandle.standardError.write(Data("slowest line: \(Int(slowest)) ms\n".utf8))
