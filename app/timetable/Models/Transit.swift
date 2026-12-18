//
//  Transit.swift
//  timetable
//
//  Domain models and line ordering, mirroring web/src/lib/categories.ts.
//

import Foundation

/// A line as shown on a badge.
struct LineRef: Hashable, Codable {
    let routeId: String
    let shortName: String?
    let color: String?
    let textColor: String?
    /// GraphQL RouteType raw value: "TRAM", "SUBWAY", "BUS", ...
    let type: String?
}

/// Line categories in BKK's order.
enum LineCategory: Int, CaseIterable {
    case metro, tram, trolleybus, bus, night, boat, hev, train, regional, other

    static func of(_ line: LineRef) -> LineCategory {
        // Volán (interurban) buses: their own group, not BKK's buses
        if line.routeId.hasPrefix("hkir_V") { return .regional }
        switch line.type {
        case "SUBWAY": return .metro
        case "TRAM": return .tram
        case "TROLLEYBUS": return .trolleybus
        case "BUS": return isNight(line) ? .night : .bus
        case "FERRY": return .boat
        // HÉV lines are H5 ... H9; any other rail is a MÁV / GYSEV train
        case "RAIL": return (line.shortName ?? "").hasPrefix("H") ? .hev : .train
        default: return .other
        }
    }

    /// BKK night buses are the black ones.
    private static func isNight(_ line: LineRef) -> Bool {
        let c = (line.color ?? "").replacingOccurrences(of: "#", with: "").lowercased()
        return c == "000000" || c == "1e1e1e" || c == "231f20"
    }

    var title: String {
        switch self {
        case .metro: return tr("Metro")
        case .tram: return tr("Tram")
        case .trolleybus: return tr("Trolleybus")
        case .bus: return tr("Bus")
        case .night: return tr("Night")
        case .boat: return tr("Boat")
        case .hev: return tr("HÉV")
        case .train: return tr("Train")
        case .regional: return tr("Volán bus")
        case .other: return tr("Other")
        }
    }
}

private let hungarian = Locale(identifier: "hu")

/// Numeric-aware, Hungarian-locale comparison ("2" < "10").
func compareText(_ a: String?, _ b: String?) -> ComparisonResult {
    (a ?? "").compare(b ?? "", options: [.numeric], range: nil, locale: hungarian)
}

/// Metro first, then tram, trolleybus, bus, ...; by line number within each.
func lineOrder(_ a: LineRef, _ b: LineRef) -> Bool {
    let ra = LineCategory.of(a).rawValue, rb = LineCategory.of(b).rawValue
    if ra != rb { return ra < rb }
    return compareText(a.shortName, b.shortName) == .orderedAscending
}

struct Platform: Identifiable, Hashable {
    let stopId: String
    let name: String?
    let code: String?
    let lat: Double?
    let lon: Double?
    let headsigns: [String]
    let routes: [LineRef]
    /// The stop's own name in the feed where it isn't the group's ("Fővám tér M"): what the API calls it on a line's or a trip's page
    var feedName: String? = nil
    var id: String { stopId }

    /// Nothing leaves here: a terminus platform.
    var isTerminus: Bool { headsigns.isEmpty && !routes.isEmpty }
}

/// Platforms ordered by the most important line stopping there.
func platformOrder(_ a: Platform, _ b: Platform) -> Bool {
    let x = a.routes.min(by: lineOrder)
    let y = b.routes.min(by: lineOrder)
    guard let x, let y else { return x != nil && y == nil }
    return lineOrder(x, y)
}

struct Station: Identifiable, Hashable {
    let stationId: String
    let name: String
    let lat: Double
    let lon: Double
    let routes: [LineRef]
    let platforms: [Platform]
    var id: String { stationId }

    /// Platforms something stops at, most important line first.
    var sortedPlatforms: [Platform] {
        platforms.filter { !$0.routes.isEmpty }.sorted(by: platformOrder)
    }
}

struct Departure: Identifiable, Hashable, Codable {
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
    /// Which call (1-based stop position) when the trip calls at this stop twice, else 0
    var call = 0

    var id: String { "\(tripId)-\(serviceDate)-\(stopId)" + (call > 0 ? "-\(call)" : "") }
    /// An arrival (trip ends here) counts down to when it arrives.
    var time: Date { terminates ? arrival : departure }
    var delay: Int? { departureDelay ?? arrivalDelay }
}

extension Array where Element == Departure {
    /// A trip calling at several platforms of a group counts once (its first stop here); both calls of a loop at one stop stay.
    func oncePerTrip() -> [Departure] {
        var first: [String: String] = [:]
        return filter { d in
            let key = "\(d.tripId)|\(d.serviceDate)"
            if let stop = first[key] { return stop == d.stopId }
            first[key] = d.stopId
            return true
        }
    }
}

/// How a time relates to the schedule.
enum RealtimeStatus {
    case scheduled, onTime, early, late

    init(realtime: Bool, delay: Int?) {
        if !realtime { self = .scheduled }
        else if let delay, abs(delay) >= 60 { self = delay > 0 ? .late : .early }
        else { self = .onTime }
    }
}

/// Selected target for a station (group) or one of its platforms.
struct StationTarget: Hashable {
    let stationId: String
    var from: String? = nil
    var lines: [String] = []
    /// Count from this time instead of now.
    var reference: Date? = nil
    /// The trip you arrived on, marked "Your trip".
    var trip: String? = nil
}

/// A line's page.
struct RouteTarget: Hashable {
    let line: LineRef
    /// Open at this stop (a saved line-from-stop) rather than at the nearest one
    var stopId: String? = nil
}

/// A departure's trip. `from` is the stop you came from; the route and headsign are what the
/// tapped row already knew, shown while the trip loads.
struct TripTarget: Hashable {
    let tripId: String
    let serviceDate: String
    var from: String? = nil
    /// Where to get off, when a planned journey says
    var to: String? = nil
    var route: LineRef? = nil
    var headsign: String? = nil
}

struct TripStop: Identifiable, Hashable, Codable {
    let stopSequence: Int
    let stopId: String
    let stationId: String?
    let name: String
    let arrival: Date
    let departure: Date
    let arrivalDelay: Int?
    let departureDelay: Int?
    let realtime: Bool
    var lat: Double? = nil
    var lon: Double? = nil
    var id: Int { stopSequence }
}

struct Trip: Hashable, Codable {
    let tripId: String
    let serviceDate: String
    let headsign: String?
    let route: LineRef?
    let stops: [TripStop]
    var vehicle: TripVehicle? = nil
}

struct TripVehicle: Hashable, Codable {
    let latitude: Double?
    let longitude: Double?
    let bearing: Double?
    let label: String?
    let plate: String?
    let model: String?
    let wheelchair: Bool
    let updated: Date?
}

enum TimeFormat {
    static let budapest = TimeZone(identifier: "Europe/Budapest")!

    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        f.timeZone = budapest
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    static func clock(_ date: Date) -> String { formatter.string(from: date) }

    private static let secondsFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "ss"
        f.timeZone = budapest
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    /// Seconds part, "05".
    static func seconds(_ date: Date) -> String { secondsFormatter.string(from: date) }
    static func hasSeconds(_ date: Date) -> Bool { seconds(date) != "00" }
}
