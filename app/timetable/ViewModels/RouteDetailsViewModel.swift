//
//  RouteDetailsViewModel.swift
//  timetable
//

import Foundation
import CoreLocation
import Observation
import TimetableAPI

struct RouteDirection: Identifiable, Hashable {
    struct StopRef: Identifiable, Hashable { let stopId: String; let name: String; var lat: Double? = nil; var lon: Double? = nil; var id: String { stopId } }
    let directionId: Int
    let headsign: String
    /// Every destination shown in this direction (trains and Volán have many)
    var headsigns: [String] = []
    let stops: [StopRef]
    var id: Int { directionId }
}

struct RouteDetail: Equatable {
    let line: LineRef
    let title: String
    let flags: [Marker]
    let directions: [RouteDirection]
}

@MainActor
@Observable
final class RouteDetailsViewModel {
    let routeId: String
    private(set) var route: RouteDetail?
    private(set) var state: LoadState = .idle
    var directionId = 0
    /// The stop whose departures the page shows: picked by hand, else the nearest to you (like the web).
    var stopId: String?
    /// "Nearest stop on this line, 300 m away" and the like; empty when the stop was picked by hand.
    private(set) var hint = ""
    private(set) var locating = false
    private var chosenAutomatically = false
    /// Choosing again on a later visit (the model is cached): away from the line the page goes back to the first stop
    private var again = false
    /// Counts the choices made by hand: a position that arrives after one doesn't move the page
    private var choices = 0

    private let client: GraphQLClient

    init(routeId: String, client: GraphQLClient = Network.shared) {
        self.routeId = routeId
        self.client = client
    }

    /// The shown stop: never a direction's last stop (nothing departs there).
    var stop: RouteDirection.StopRef? {
        guard let d = direction else { return nil }
        return d.stops.first { $0.stopId == stopId } ?? d.stops.first
    }

    /// Same place by name when switching direction, unless that is where the new direction ends: then its first stop.
    func swapDirection() {
        guard let target = otherDirection else { return }
        let name = stop?.name
        let match = target.stops.dropLast().first { $0.name == name } ?? target.stops.first
        directionId = target.directionId
        stopId = match?.stopId
        hint = ""
        choices += 1
    }

    func pick(_ stopId: String) { self.stopId = stopId; hint = ""; choices += 1 }

    /// The page was opened at a stop (a saved line-from-stop): that stop, no nearest one looked for. Where one direction ends
    /// and the other starts at the same stop, the one leaving from it; a stop the line no longer has: its first stop
    /// (web: `chooseStop` with a stop given).
    func open(at stop: String) {
        guard let route else { return }
        func has(_ stops: some Sequence<RouteDirection.StopRef>) -> Bool { stops.contains { $0.stopId == stop } }
        let d = route.directions.first { has($0.stops.dropLast()) } ?? route.directions.first { has($0.stops) } ?? route.directions.first
        directionId = d?.directionId ?? 0
        stopId = d.flatMap { has($0.stops) ? stop : $0.stops.first?.stopId }
        hint = ""
        // Coming back to the page keeps it (see `chooseNearest`)
        chosenAutomatically = true
        choices += 1
    }

    /// Nearest stop on the line within 1 km (skipping each direction's last stop), else the end stop closest to you, else the first stop.
    func chooseNearest() async {
        guard let route, !route.directions.isEmpty, !chosenAutomatically else { return }
        chosenAutomatically = true
        locating = true
        hint = tr("Finding your location…")
        let asked = choices
        let here = await LocationManager.shared.currentLocation()
        locating = false
        // A stop or direction picked while the position was looked for stays
        guard asked == choices else { return }
        guard let here else {
            hint = ""
            if stopId == nil { stopId = route.directions.first?.stops.first?.stopId; directionId = route.directions.first?.directionId ?? 0 }
            return
        }
        func metres(_ s: RouteDirection.StopRef) -> Double? {
            guard let la = s.lat, let lo = s.lon else { return nil }
            return CLLocation(latitude: la, longitude: lo).distance(from: CLLocation(latitude: here.latitude, longitude: here.longitude))
        }
        var nearest: (RouteDirection, RouteDirection.StopRef, Double)?
        for d in route.directions {
            for s in d.stops.dropLast() { if let m = metres(s), m < (nearest?.2 ?? .infinity) { nearest = (d, s, m) } }
        }
        if let n = nearest, n.2 <= 1000 {
            directionId = n.0.directionId; stopId = n.1.stopId
            hint = tr("Nearest stop on this line, \(Self.distance(n.2)) away")
            return
        }
        // Not near the line: stay on one end stop and don't move the view to the closest end.
        // The direction button switches to the other end (see swapDirection).
        if stopId == nil || again {
            directionId = route.directions.first?.directionId ?? 0
            stopId = route.directions.first?.stops.first?.stopId
        }
        hint = ""
    }

    /// The page was opened (not come back to): the nearest stop is looked for anew, as on the web. The model outlives the
    /// page (`RouteCache`), so without this a line opened again elsewhere showed the stop and "nearest stop" of last time.
    /// The last stop stays on screen until the position is known.
    func visit() async {
        again = chosenAutomatically
        chosenAutomatically = false
        await chooseNearest()
        again = false
    }

    /// Back to the automatic choice (the location button).
    func useNearest() async { chosenAutomatically = false; stopId = nil; await chooseNearest() }

    private static func distance(_ m: Double) -> String { m < 1000 ? "\(Int(m.rounded())) m" : String(format: "%.1f km", m / 1000) }

    var direction: RouteDirection? { route?.directions.first { $0.directionId == directionId } ?? route?.directions.first }
    var otherDirection: RouteDirection? { route?.directions.first { $0.directionId != direction?.directionId } }

    private var loading: Task<Void, Never>?

    /// The API's answer is in (the schedule's version of the line has no description and no marks but the kept ones)
    private var answered = false
    /// The stops shown are the schedule's, the same data the departures come from: the API's answer doesn't replace them
    private var scheduled = false

    /// Something to show: the schedule's version of the line at once, the API's when it answers. Without the first, waits for the
    /// second, also for a load already under way (a prefetch).
    func ensureLoaded() async {
        await showStored()
        if route == nil { await load() } else if !answered { Task { await load() } }
    }

    /// What only the API knows of a line changes rarely: kept for the next time
    private struct Extras: Codable { let title: String; let marks: [String] }
    private static let extrasKey = "line-extras-v1"
    private static func extras(_ id: String) -> Extras? {
        (UserDefaults.standard.dictionary(forKey: extrasKey)?[id] as? Data).flatMap { try? JSONDecoder().decode(Extras.self, from: $0) }
    }

    /// As BKK writes its descriptions, "Jászai Mari tér / Keleti pályaudvar M": the way back's end first
    private static func title(_ directions: [RouteDirection]) -> String {
        let ends = directions.sorted { $0.directionId > $1.directionId }.map(\.headsign).filter { !$0.isEmpty }
        if ends.count == 2 { return ends.joined(separator: " / ") }
        return [directions.first?.stops.first?.name, directions.first?.stops.last?.name].compactMap { $0 }.joined(separator: " / ")
    }

    /// In the order the API's answer is shown
    private static func order(_ m: [Marker]) -> [Marker] { [.frontDoor, .replacement, .lowFloor, .demand, .circular].filter(m.contains) }

    private func showStored() async {
        guard route == nil, let stored = await ScheduleStore.shared.line(routeId), route == nil else { return }
        let known = Self.extras(routeId), first = stored.directions[0]
        // (never opened with a connection: the stored Routes list has the same title and marks)
        let listed = known == nil ? RoutesViewModel.stored(routeId) : nil
        route = RouteDetail(line: stored.line, title: known?.title ?? listed?.desc ?? listed?.longName ?? Self.title(stored.directions),
                            flags: known?.marks.compactMap(Marker.init) ?? Self.order(listed?.marks ?? []), directions: stored.directions)
        scheduled = true
        directionId = first.directionId
        if !state.isLoading { state = .idle }
    }

    func load() async {
        if let loading { return await loading.value }
        let task = Task { await fetch() }
        loading = task
        await task.value
        loading = nil
    }

    private func fetch() async {
        state = .loading
        do {
            let data = try await client.fetch(RouteByIdQuery(routeId: routeId))
            guard let r = data.route else { state = .failed(tr("Route not found.")); return }
            var marks: [Marker] = []
            if r.flags.frontDoor { marks.append(.frontDoor) }
            if r.flags.replacement { marks.append(.replacement) }
            if r.flags.lowFloor { marks.append(.lowFloor) }
            if r.flags.demandResponsive { marks.append(.demand) }
            if r.flags.circular { marks.append(.circular) }
            let line = LineRef(routeId: r.routeId, shortName: r.shortName, color: r.color, textColor: r.textColor, type: r.type?.rawValue)
            let directions = scheduled && route != nil ? route!.directions : (r.directions ?? []).map { d in
                RouteDirection(directionId: d.directionId, headsign: d.headsign, headsigns: d.headsigns,
                               stops: d.stops.map { RouteDirection.StopRef(stopId: $0.stopId, name: $0.name ?? $0.stopId, lat: $0.lat, lon: $0.lon) })
            }
            let fresh = RouteDetail(line: line, title: r.desc ?? r.longName ?? r.shortName ?? r.routeId, flags: marks, directions: directions)
            // The direction and stop on screen stay, unless the line no longer has that direction
            if route == nil || !directions.contains(where: { $0.directionId == directionId }) { directionId = directions.first?.directionId ?? 0 }
            if fresh != route { route = fresh }
            answered = true
            state = .idle
            if let d = try? JSONEncoder().encode(Extras(title: fresh.title, marks: marks.map(\.rawValue))) {
                var all = UserDefaults.standard.dictionary(forKey: Self.extrasKey) ?? [:]
                all[routeId] = d
                UserDefaults.standard.set(all, forKey: Self.extrasKey)
            }
        } catch {
            state = .failure(error)
        }
    }
}

/// Line pages built ahead of the tap: the list prefetches a line as soon as a finger lands on it,
/// so the page usually opens with its data already there.
@MainActor
enum RouteCache {
    private static var models: [String: RouteDetailsViewModel] = [:]

    static func model(for id: String) -> RouteDetailsViewModel {
        if let m = models[id] { return m }
        if models.count > 60 { models.removeAll() }
        let m = RouteDetailsViewModel(routeId: id)
        models[id] = m
        return m
    }

    static func prefetch(_ id: String) {
        let m = model(for: id)
        guard m.route == nil, !m.state.isLoading else { return }
        Task { await m.ensureLoaded() }
    }
}
