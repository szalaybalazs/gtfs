//
//  The few app types the planner and schedule files name, cut down to what they use (the real ones: Models/Transit.swift,
//  ViewModels/DeparturesViewModel.swift). When the build here fails on one of them, copy the new field over.
//

import Foundation

struct LineRef: Hashable, Codable {
    let routeId: String
    let shortName: String?
    let color: String?
    let textColor: String?
    let type: String?
}

struct Departure: Hashable {
    let tripId: String
    let serviceDate: String
    let stopId: String
    let headsign: String?
    let arrival: Date
    let departure: Date
    let arrivalDelay: Int?
    let departureDelay: Int?
    let realtime: Bool
    let wheelchairAccessible: Bool
    let bikesAllowed: Bool
    let frontDoor: Bool
    let onRequest: Bool
    let terminates: Bool
    let route: LineRef?
    var call = 0
}

struct DeparturesRequest: Hashable {
    var stopIds: [String]
    var routeIds: [String]? = nil
    var limit: Int
    var after: Date? = nil
    var arrivals = false
    var perLine: Int? = nil
    var hours: Int? = nil
    var atLeast: Int? = nil
}

enum RealtimeStatus {
    case scheduled, onTime, early, late

    init(realtime: Bool, delay: Int?) {
        if !realtime { self = .scheduled }
        else if let delay, abs(delay) >= 60 { self = delay > 0 ? .late : .early }
        else { self = .onTime }
    }
}

enum TimeFormat {
    static let budapest = TimeZone(identifier: "Europe/Budapest")!
}
