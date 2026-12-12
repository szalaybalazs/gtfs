//
//  Stubs.swift
//  The app's types the schedule decoder and engine use, cut to what they touch (the real ones: Models/Transit.swift,
//  ViewModels/DeparturesViewModel.swift). When the engine starts using another field, add it here.
//

import Foundation

struct LineRef: Hashable {
    let routeId: String
    let shortName: String?
    let color: String?
    let textColor: String?
    let type: String?
}

struct Departure {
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

struct DeparturesRequest {
    var stopIds: [String]
    var routeIds: [String]? = nil
    var limit: Int
    var after: Date? = nil
    var arrivals = false
    var perLine: Int? = nil
    var hours: Int? = nil
    var atLeast: Int? = nil
}

enum TimeFormat {
    static let budapest = TimeZone(identifier: "Europe/Budapest")!
}
