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
    /// `vehicle`: only as the start, the one you are on (T-81)
    case here, place(PlanPlace), vehicle(PlanVehicle)
    var name: String {
        switch self {
        case .here: tr("My location")
        case .place(let p): p.name
        case .vehicle(let v): [v.line.shortName, v.headsign].compactMap { $0 }.joined(separator: " · ")
        }
    }
    var vehicle: PlanVehicle? { if case .vehicle(let v) = self { v } else { nil } }
}

/// A place kept for the planner (`plan-saved`, T-94): Home, there from the start and empty until it is given an address, and any others you name
struct SavedPlace: Codable, Hashable, Identifiable, Sendable {
    static let home = "home"
    var id: String
    /// "" for Home, which is called so in each language
    var name: String
    var place: PlanPlace
    var isHome: Bool { id == Self.home }
    var title: String { isHome ? tr("place.home") : name }
    /// As an end of a journey: under its own name, the address beside it
    var end: PlanPlace { PlanPlace(name: title, detail: place.name, lat: place.lat, lon: place.lon, stationId: place.stationId) }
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
    /// Home first, the others as they were added
    private(set) var saved: [SavedPlace] { didSet { UserDefaults.standard.set(try? JSONEncoder().encode(saved), forKey: Self.savedKey) } }
    /// The first list: what the search itself found (`journeys` is these, then `later`)
    private var first: [Journey] = []
    /// When the first list leaves from
    private var firstAt = Date.distantPast
    /// Those "Later" added
    private var later: [Journey] = []
    /// Where "Later" got to: its last search and all that found (nil: nowhere yet)
    private var laterFrom: JourneyPlanner.LaterFrom?
    private var planned: Key?
    private static let atLeast = 4
    private static let recentKey = "plan-recent"
    private static let savedKey = "plan-saved"

    init() {
        recent = UserDefaults.standard.data(forKey: Self.recentKey).flatMap { try? JSONDecoder().decode([PlanPlace].self, from: $0) } ?? []
        saved = UserDefaults.standard.data(forKey: Self.savedKey).flatMap { try? JSONDecoder().decode([SavedPlace].self, from: $0) } ?? []
    }

    /// `id` nil: a new one. Of one already there the address changes
    @discardableResult func save(_ id: String?, name: String = "", place: PlanPlace) -> SavedPlace {
        if let i = saved.firstIndex(where: { $0.id == id }) { saved[i].place = place; return saved[i] }
        let new = SavedPlace(id: id ?? UUID().uuidString, name: name, place: place)
        saved.insert(new, at: new.isHome ? 0 : saved.count)
        return new
    }
    func rename(_ id: String, _ name: String) { if let i = saved.firstIndex(where: { $0.id == id }) { saved[i].name = name } }
    func remove(_ id: String) { saved.removeAll { $0.id == id } }
    /// The way there at once: now, from where you are (or the vehicle you are on)
    func plan(to s: SavedPlace) {
        if from?.vehicle == nil { from = .here }
        to = .place(s.end)
        time = .now
    }

    func remember(_ p: PlanPlace) {
        recent = Array(([p] + recent.filter { !$0.same(p) }).prefix(8))
        UserDefaults.standard.set(try? JSONEncoder().encode(recent), forKey: Self.recentKey)
    }

    func swap() { if from?.vehicle == nil { (from, to) = (to, from) } }

    /// The place to go is still to be asked for: the page opens its picker (from a trip's page)
    var asksTo = false
    /// From the vehicle you are on: now, to where the form already says, if that is a place
    func start(on v: PlanVehicle) {
        from = .vehicle(v)
        time = .now
        if to == .here { to = nil }
        asksTo = to == nil
    }

    /// Where one of its journeys goes: the place picked, or the journey's own end (to where you are)
    func goal(of j: Journey) -> PlanPlace? {
        if case .place(let p)? = to { return p }
        return j.legs.last.map { leg in
            let p = switch leg { case .walk(let w): w.to; case .ride(let r): r.to }
            return PlanPlace(name: p.name ?? tr("Destination"), lat: p.lat, lon: p.lon)
        }
    }

    /// Everything a plan depends on: a change plans again.
    struct Key: Equatable { let from: PlanEnd?; let to: PlanEnd?; let time: PlanTime; let walkKmh: Double }
    func key(_ walkKmh: Double) -> Key { Key(from: from, to: to, time: time, walkKmh: walkKmh) }

    private func point(_ end: PlanEnd) async -> JourneyPoint? {
        switch end {
        case .place(let p): return JourneyPoint(name: p.name, lat: p.lat, lon: p.lon)
        // (not used: the plan starts from the stop it left last)
        case .vehicle(let v): return JourneyPoint(name: v.headsign, lat: 0, lon: 0)
        case .here:
            guard let c = await LocationManager.shared.currentLocation() else { return nil }
            return JourneyPoint(name: tr("My location"), lat: c.latitude, lon: c.longitude)
        }
    }

    /// A stop picked as an end: its platforms are the place
    private static func platforms(_ end: PlanEnd) async -> Set<String> {
        guard case .place(let p) = end, let id = p.stationId else { return [] }
        return Set(await StopsSnapshotStore.shared.station(id)?.platforms.map(\.stopId) ?? [])
    }

    private func query(_ walkKmh: Double) async -> JourneyQuery? {
        guard let from, let to else { return nil }
        guard let a = await point(from), let b = await point(to) else { return nil }
        var q = JourneyQuery(from: a, to: b)
        q.settings.walkKmh = walkKmh
        q.fromStops = await Self.platforms(from)
        q.toStops = await Self.platforms(to)
        q.aboard = from.vehicle?.aboard
        q.walks = await WalkRouter.shared.known(from: a, to: b)
        return q
    }

    /// When the list leaves from (arrive-by: when it is to be there)
    private var when: Date {
        switch time {
        case .now: Date()
        case .leave(let t), .arrive(let t): t
        }
    }

    /// Plans from the timetable at once, then again with the real times at the stops of what was found (a vehicle running
    /// early or late changes what can be caught), then with the walks at the ends measured, and every 30 s while it leaves
    /// within 90 min ("now", or "leave at" then; web and Android: usePlanner.ts).
    func run(walkKmh: Double) async {
        // Back from a journey: what was found stays and is only brought up to date
        let again = planned == key(walkKmh) && state == .ready
        planned = key(walkKmh)
        guard from != nil, to != nil else { state = .idle; journeys = []; first = []; later = []; return }
        // A vehicle that has reached its end is nobody's start any more (the form is kept for the app's life)
        // (with no live time at hand it may be running late: an hour's grace, as everywhere)
        if let v = from?.vehicle, let last = await ScheduleStore.shared.trip(v.target)?.stops.last, last.arrival.addingTimeInterval(last.realtime ? 0 : 3600) < Date() {
            if from?.vehicle == v { from = .here }
            return
        }
        if !again {
            first = []
            later = []
            laterFrom = nil
            ended = false
            journeys = []
            state = .loading
        }
        var start = !again
        while !Task.isCancelled {
            guard let q = await query(walkKmh) else {
                if !Task.isCancelled, start { state = .noLocation }
                return
            }
            if start {
                let at = when
                guard let found = await ScheduleStore.shared.journeys(q, time) else {
                    guard !Task.isCancelled else { return }
                    // The schedule may still be downloading: look again
                    state = .noSchedule
                    try? await Task.sleep(for: .seconds(2))
                    continue
                }
                guard !Task.isCancelled else { return }
                merge(found, at: at)
                state = .ready
            }
            if isSoon {
                // A plan around the real times may use other stops, whose times aren't known yet: they are asked for in turn
                // (those already known stay in)
                var seen = journeys
                for _ in 0..<3 {
                    let at = when
                    guard let live = await ScheduleStore.shared.journeys(q, time, seen: seen), !Task.isCancelled else { break }
                    // Those added by "Later" aren't searched for again: their times are brought up to date instead
                    later = await ScheduleStore.shared.listed(later, walkKmh: walkKmh, at: at)
                    let known = Set(seen.flatMap(\.rides).flatMap { [$0.from.stopId, $0.to.stopId] })
                    merge(live, at: at)
                    if live.flatMap(\.rides).allSatisfy({ known.contains($0.from.stopId) && known.contains($0.to.stopId) }) { break }
                    seen += live
                }
            }
            if start {
                // The walks at the ends, measured by Apple Maps: planned again with them (twice at most: the second plan may
                // use other stops), and with the real times at hand
                for _ in 0..<2 where !Task.isCancelled {
                    let at = when
                    guard await WalkRouter.shared.measure(journeys, exits: ScheduleStore.shared.exits(of: journeys)), let q = await query(walkKmh),
                          let again = await ScheduleStore.shared.journeys(q, time, seen: isSoon ? journeys : [], ask: false), !Task.isCancelled else { break }
                    merge(again, at: at)
                }
                // Not everyone leaves this minute: a few more without asking
                // (from a vehicle there is no later: it is this one)
                if case .arrive = time {} else if q.aboard == nil {
                    for _ in 0..<3 where !Task.isCancelled && first.contains(where: { !$0.rides.isEmpty }) && journeys.count < Self.atLeast { await more(walkKmh: walkKmh) }
                }
            }
            start = false
            guard isSoon else { return }
            try? await Task.sleep(for: .seconds(30))
        }
    }

    /// Pull to refresh: a new position and the newest real times.
    func refresh(walkKmh: Double) async {
        let at = when
        guard let q = await query(walkKmh), let found = await ScheduleStore.shared.journeys(q, time, seen: isSoon ? journeys : []) else { return }
        if isSoon { later = await ScheduleStore.shared.listed(later, walkKmh: walkKmh, at: at) }
        merge(found, at: at)
    }

    /// Real times are only known for the next hour or so
    private var isSoon: Bool {
        switch time {
        case .now: true
        case .leave(let t): abs(t.timeIntervalSinceNow) < 90 * 60
        case .arrive: false
        }
    }

    /// A new first list, planned for `at`; those added by "Later" stay below it
    private func merge(_ live: [Journey], at: Date) {
        first = live
        firstAt = at
        let seen = Set(live.map(\.id))
        // Not those that have left meanwhile, nor those now among the first
        later = later.filter { !seen.contains($0.id) && (time != .now || $0.departure > Date()) }
        journeys = live + later
    }

    private(set) var loadingLater = false
    /// "Later" found nothing more
    private(set) var ended = false
    /// The next journeys, added below ("Later", `JourneyPlanner.later`): on from the last such search, or from the first list.
    func more(walkKmh: Double) async {
        guard !loadingLater, !ended, let wanted = planned, from?.vehicle == nil else { return }
        loadingLater = true
        defer { loadingLater = false }
        guard let q = await query(walkKmh) else { return }
        // (a first list that has moved on past it, as "now" does with time, starts it again)
        let last = laterFrom.flatMap { $0.at >= firstAt ? $0 : nil } ?? JourneyPlanner.LaterFrom(at: firstAt, departures: first.filter { !$0.rides.isEmpty && !$0.hurry }.map(\.departure))
        // With the real times known for what is listed (as the web): a late vehicle is offered at its real time, a
        // cancelled one not at all
        guard let more = await ScheduleStore.shared.later(q, last: last, listed: journeys, live: isSoon) else { return }
        // Another search was started meanwhile
        guard planned == wanted else { return }
        laterFrom = more.last
        ended = more.ended
        later += more.journeys
        journeys += more.journeys
    }
}

/// Addresses and places from Apple Maps, as you type.
@MainActor
@Observable
final class AddressSearch: NSObject, MKLocalSearchCompleterDelegate {
    private(set) var results: [MKLocalSearchCompletion] = []
    /// Asked, with no answer listed yet: empty rows keep the place, so the stops under them don't jump
    private(set) var waiting = false
    /// Apple couldn't be asked (offline)
    private(set) var failed = false
    static let rows = 5
    private let completer = MKLocalSearchCompleter()
    /// Nothing found: the last results go only if it stays so (between two letters the list would collapse and come back)
    private var emptying: Task<Void, Never>?
    /// The text last searched for
    private var asked: String?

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
        if q.count < 3 { completer.cancel(); asked = nil; emptying?.cancel(); results = []; waiting = false; failed = false } else if asked != q {
            asked = q
            // (a list about to go for the last text waits for this one's answer)
            emptying?.cancel()
            // The same text again after a cancel (typed, deleted, typed): the completer only looks when it changes
            if completer.queryFragment == q { completer.queryFragment = "" }
            completer.queryFragment = q
            waiting = results.isEmpty && !failed
        }
    }

    nonisolated func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        MainActor.assumeIsolated { show(Array(completer.results.prefix(8)), failed: false) }
    }
    nonisolated func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
        // (nothing found is an error too, not a failure)
        let offline = (error as? MKError)?.code != .placemarkNotFound
        MainActor.assumeIsolated { show([], failed: offline) }
    }
    private func show(_ found: [MKLocalSearchCompletion], failed: Bool) {
        emptying?.cancel()
        guard found.isEmpty, !results.isEmpty || waiting else { results = found; waiting = false; self.failed = failed; return }
        emptying = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            results = []; waiting = false; self.failed = failed
        }
    }

    func place(_ c: MKLocalSearchCompletion) async -> PlanPlace? {
        guard let item = try? await MKLocalSearch(request: .init(completion: c)).start().mapItems.first else { return nil }
        let at = item.placemark.coordinate, pm = item.placemark
        // An address is named by its street and house number (Hungarian order), never only by its town as Apple's title can be
        if item.pointOfInterestCategory == nil, let p = Self.place(street: pm.thoroughfare, number: pm.subThoroughfare, pm.subLocality, pm.locality, at: at) { return p }
        return PlanPlace(name: c.title, detail: c.subtitle.isEmpty ? nil : c.subtitle, lat: at.latitude, lon: at.longitude)
    }

    static func place(street: String?, number: String?, _ district: String?, _ town: String?, at: CLLocationCoordinate2D) -> PlanPlace? {
        guard let street else { return nil }
        let name = [street, number].compactMap { $0 }.joined(separator: " ")
        let detail = [district, town].compactMap { $0 }.filter { $0 != name }.joined(separator: ", ")
        return PlanPlace(name: name, detail: detail.isEmpty ? nil : detail, lat: at.latitude, lon: at.longitude)
    }

    /// As `pickerLayout` in shared/src/planner/placeSearch.ts: addresses come first (five, or all for a house number), then a
    /// few stops (3 for a house number or a street word, 5 otherwise); with no address, every stop.
    static func layout(_ text: String, places: Int) -> (addresses: Int, stops: Int) {
        let q = text.trimmingCharacters(in: .whitespaces), number = q.rangeOfCharacter(from: .decimalDigits) != nil
        let street = #"(^|\s)(utca|u\.|út|útja|tér|tere|körút|krt\.?|körtér|sor|köz|fasor|sétány|rakpart|rkp\.?|lakótelep|ltp\.?|dűlő|lépcső|sugárút|határút|street|road|square|avenue)(\s|$|\d)"#
        let few = number || q.range(of: street, options: [.regularExpression, .caseInsensitive]) != nil
        return (number ? 8 : rows, places == 0 ? .max : few ? 3 : 5)
    }
}
