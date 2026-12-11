//
//  PlannerViewModel.swift
//  timetable
//
//  The journey planner's form and its results (web: shared/src/planner/places.ts, usePlanner.ts).
//

import CoreLocation
import Foundation
import MapKit
import Observation

/// A journey's end as picked: a stop group, an address or a point. `here` is the device's position.
struct PlanPlace: Codable, Hashable, Sendable {
    var name: String
    /// The street or town under an address
    var detail: String?
    var lat: Double
    var lon: Double
    var stationId: String?
    /// The same place, for the list of recent ones (a search may give an address slightly different coordinates)
    func same(_ o: PlanPlace) -> Bool { stationId != nil ? stationId == o.stationId : o.stationId == nil && name == o.name && detail == o.detail }
}

enum PlanEnd: Hashable, Sendable {
    case here, place(PlanPlace)
    var name: String { switch self { case .here: tr("My location"); case .place(let p): p.name } }
}

enum PlanTime: Hashable, Sendable { case now, leave(Date), arrive(Date) }

@MainActor
@Observable
final class PlannerViewModel {
    /// Kept for the app's life: coming back to the tab finds the form as it was
    static let shared = PlannerViewModel()

    enum State { case idle, loading, ready, noLocation, noSchedule }

    var from: PlanEnd? = .here
    var to: PlanEnd?
    var time = PlanTime.now
    private(set) var state = State.idle
    private(set) var journeys: [Journey] = []
    private(set) var recent: [PlanPlace]
    /// "Later" adds journeys that leave after these
    private var later: [Journey] = []
    /// The last ones added: the next "Later" starts from them
    private var batch: [Journey] = []
    private var planned: Key?
    private static let atLeast = 4
    private static let recentKey = "plan-recent"

    init() {
        recent = UserDefaults.standard.data(forKey: Self.recentKey).flatMap { try? JSONDecoder().decode([PlanPlace].self, from: $0) } ?? []
    }

    func remember(_ p: PlanPlace) {
        recent = Array(([p] + recent.filter { !$0.same(p) }).prefix(8))
        UserDefaults.standard.set(try? JSONEncoder().encode(recent), forKey: Self.recentKey)
    }

    func swap() { (from, to) = (to, from) }

    /// Everything a plan depends on: a change plans again.
    struct Key: Equatable { let from: PlanEnd?; let to: PlanEnd?; let time: PlanTime; let walkKmh: Double }
    func key(_ walkKmh: Double) -> Key { Key(from: from, to: to, time: time, walkKmh: walkKmh) }

    private func point(_ end: PlanEnd) async -> JourneyPoint? {
        switch end {
        case .place(let p): return JourneyPoint(name: p.name, lat: p.lat, lon: p.lon)
        case .here:
            guard let c = await LocationManager.shared.currentLocation() else { return nil }
            return JourneyPoint(name: tr("My location"), lat: c.latitude, lon: c.longitude)
        }
    }

    private func query(_ walkKmh: Double) async -> JourneyQuery? {
        guard let from, let to else { return nil }
        guard let a = await point(from), let b = await point(to) else { return nil }
        var q = JourneyQuery(from: a, to: b)
        q.settings.walkKmh = walkKmh
        q.walks = await WalkRouter.shared.known(from: a, to: b)
        return q
    }

    /// Plans from the timetable at once, then again with the delays of the vehicles found, and every 30 s while it is about now.
    func run(walkKmh: Double) async {
        // Back from a journey: what was found stays and is only brought up to date
        let again = planned == key(walkKmh) && state == .ready
        planned = key(walkKmh)
        guard from != nil, to != nil else { state = .idle; journeys = []; later = []; return }
        if !again {
            later = []
            batch = []
            ended = false
            journeys = []
            state = .loading
        }
        var first = !again
        while !Task.isCancelled {
            guard let q = await query(walkKmh) else {
                if !Task.isCancelled, first { state = .noLocation }
                return
            }
            if first {
                guard let found = await ScheduleStore.shared.journeys(q, time) else {
                    guard !Task.isCancelled else { return }
                    // The schedule may still be downloading: look again
                    state = .noSchedule
                    try? await Task.sleep(for: .seconds(2))
                    continue
                }
                guard !Task.isCancelled else { return }
                journeys = found
                state = .ready
                // The walks at the ends, measured by Apple Maps: planned again with them (twice at most: the second plan may
                // use other stops)
                for _ in 0..<2 where !Task.isCancelled {
                    guard await WalkRouter.shared.measure(journeys), let q = await query(walkKmh),
                          let again = await ScheduleStore.shared.journeys(q, time), !Task.isCancelled else { break }
                    journeys = again
                }
                // Not everyone leaves this minute: a few more without asking
                if case .arrive = time {} else {
                    for _ in 0..<3 where !Task.isCancelled && journeys.contains(where: { !$0.rides.isEmpty }) && journeys.count < Self.atLeast { await more(walkKmh: walkKmh) }
                }
            }
            first = false
            guard isSoon else { return }
            // Twice: a plan around the delays may use other vehicles, whose delays aren't known yet
            for _ in 0..<2 {
                let before = journeys + later
                if let live = await ScheduleStore.shared.journeys(q, time, seen: before), !Task.isCancelled {
                    // Those added by "Later" aren't searched for again: their times are brought up to date instead
                    later = await ScheduleStore.shared.live(later, walkKmh: walkKmh)
                    let known = Set(before.flatMap(\.rides).map(\.tripId))
                    merge(live)
                    if live.flatMap(\.rides).allSatisfy({ known.contains($0.tripId) }) { break }
                }
            }
            guard time == .now || later.isEmpty else { return }
            try? await Task.sleep(for: .seconds(30))
        }
    }

    /// Pull to refresh: a new position and the newest delays.
    func refresh(walkKmh: Double) async {
        guard let q = await query(walkKmh), let found = await ScheduleStore.shared.journeys(q, time, seen: isSoon ? journeys : []) else { return }
        merge(found)
    }

    /// Delays are only known for the next hour or so
    private var isSoon: Bool {
        switch time {
        case .now: true
        case .leave(let t): abs(t.timeIntervalSinceNow) < 90 * 60
        case .arrive: false
        }
    }

    private func merge(_ live: [Journey]) {
        let seen = Set(live.map(\.id))
        journeys = live + later.filter { !seen.contains($0.id) && (time != .now || $0.departure > Date()) }
    }

    private(set) var loadingLater = false
    /// "Later" found nothing more
    private(set) var ended = false
    /// Journeys leaving after the first one shown (the soonest of the last batch), added below: the same search a minute later,
    /// until it gives something new.
    func more(walkKmh: Double) async {
        guard !loadingLater, !ended, let wanted = planned else { return }
        loadingLater = true
        defer { loadingLater = false }
        guard let q = await query(walkKmh) else { return }
        let seen = Set(journeys.map(\.id))
        var from = (batch.isEmpty ? journeys : batch).filter { !$0.rides.isEmpty }, after = Date.distantPast
        for _ in 0..<8 {
            guard let next = from.map({ $0.departure.addingTimeInterval(60) }).min(), next > after else { break }
            after = next
            // With the delays known for what is listed (as the web): a late vehicle is offered at its real time, a
            // cancelled one not at all
            guard let found = await ScheduleStore.shared.journeys(q, .leave(next), seen: isSoon ? journeys : [], ask: false) else { return }
            // Another search was started meanwhile
            guard planned == wanted else { return }
            from = found.filter { !$0.rides.isEmpty }
            let new = from.filter { !$0.hurry && !seen.contains($0.id) }.map { var j = $0; j.labels = []; return j }
            guard new.isEmpty else {
                batch = new
                later += new
                journeys += new
                return
            }
        }
        ended = true
    }
}

/// Addresses and places from Apple Maps, as you type.
@MainActor
@Observable
final class AddressSearch: NSObject, MKLocalSearchCompleterDelegate {
    private(set) var results: [MKLocalSearchCompletion] = []
    private let completer = MKLocalSearchCompleter()

    override init() {
        super.init()
        completer.delegate = self
        completer.resultTypes = [.address, .pointOfInterest]
        completer.region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 47.4979, longitude: 19.0402),
                                              span: MKCoordinateSpan(latitudeDelta: 0.5, longitudeDelta: 0.7))
        completer.regionPriority = .required
    }

    func search(_ text: String) {
        let q = text.trimmingCharacters(in: .whitespaces)
        if q.count < 3 { completer.cancel(); results = [] } else { completer.queryFragment = q }
    }

    nonisolated func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        MainActor.assumeIsolated { results = Array(completer.results.prefix(8)) }
    }
    nonisolated func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
        MainActor.assumeIsolated { results = [] }
    }

    func place(_ c: MKLocalSearchCompletion) async -> PlanPlace? {
        guard let item = try? await MKLocalSearch(request: .init(completion: c)).start().mapItems.first else { return nil }
        let at = item.placemark.coordinate
        return PlanPlace(name: c.title, detail: c.subtitle.isEmpty ? nil : c.subtitle, lat: at.latitude, lon: at.longitude)
    }
}
