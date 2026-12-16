//
//  ActiveJourney.swift
//  timetable
//
//  The journey that was started (T-71): one at a time, kept on the device with the times it last had (the feed forgets a
//  vehicle's past stops), so that it survives a restart. Web and Android: shared/src/planner/activeJourney.ts.
//

import BackgroundTasks
import Foundation
import Observation

@MainActor
@Observable
final class ActiveJourney {
    static let shared = ActiveJourney()

    private struct Stored: Codable { let journey: Journey; let to: PlanPlace }
    /// The journey with its live times; nil: none is under way. Another one takes its place when the rest is swapped
    private(set) var model: JourneyViewModel?
    /// The whole journey is open over the page (grown out of the bar)
    var open = false
    /// Where it goes: for planning the rest again
    @ObservationIgnored private var to: PlanPlace?
    private static let key = "active-journey-v1"
    /// Over this long after the arrival
    private static let over: TimeInterval = 600

    private init() {
        guard let d = UserDefaults.standard.data(forKey: Self.key), let s = try? JSONDecoder().decode(Stored.self, from: d),
              s.journey.arrival.addingTimeInterval(Self.over) > Date() else {
            Task { await JourneyActivity.end() }
            return
        }
        to = s.to
        model = JourneyViewModel(s.journey)
    }

    func start(_ j: Journey, to: PlanPlace) {
        self.to = to
        model = JourneyViewModel(j)
        keep()
        Task { await JourneyActivity.start(j, updated: nil) }
    }

    /// Another way on from a change; the destination stays
    private func change(_ j: Journey) {
        model = JourneyViewModel(j)
        keep()
    }

    func end() {
        open = false
        model = nil
        to = nil
        UserDefaults.standard.removeObject(forKey: Self.key)
        Task { await JourneyActivity.end() }
    }

    /// The journey as it now stands: what a restart goes on from
    func keep() {
        guard let model, let to, let d = try? JSONEncoder().encode(Stored(journey: model.journey, to: to)) else { return }
        UserDefaults.standard.set(d, forKey: Self.key)
    }

    /// Its live times while the bar is there; ends it a while after you have arrived
    func run(_ model: JourneyViewModel) async {
        await ScheduleStore.shared.loadPlanner()
        async let live: Void = model.run(walkKmh: AppSettings.shared.walkKmh)
        while !Task.isCancelled, self.model === model {
            if model.journey.arrival.addingTimeInterval(Self.over) < Date() { end(); break }
            await JourneyActivity.update(model.journey, updated: model.updated)
            try? await Task.sleep(for: .seconds(10))
        }
        _ = await live
    }

    /// The newest times for the lock screen, in the background or on coming back
    func refresh() async {
        guard let model else { return }
        if model.journey.arrival.addingTimeInterval(Self.over) < Date() { end(); return }
        await model.refresh(walkKmh: AppSettings.shared.walkKmh)
        guard self.model === model else { return }
        keep()
        await JourneyActivity.update(model.journey, updated: model.updated)
    }

    /// Asks iOS to wake the app now and then during the journey, as for a followed trip (it decides when)
    func scheduleRefresh() {
        guard model != nil else { return }
        let r = BGAppRefreshTaskRequest(identifier: TripFollower.refreshTask)
        r.earliestBeginDate = Date().addingTimeInterval(120)
        try? BGTaskScheduler.shared.submit(r)
    }

    // MARK: Another way on

    struct Way: Identifiable { let rest: Journey; let whole: Journey; var id: String { rest.id } }

    /// Other ways on from the ride at `at` (`Journey.restFrom`), each with the whole journey it would make: with the times
    /// known at once, then with those of the stops it found. nil: no timetable on the device.
    func ways(_ model: JourneyViewModel, at: Int, found: ([Way]) -> Void) async {
        guard let to else { return }
        let goal = JourneyPoint(name: to.name, lat: to.lat, lon: to.lon), walkKmh = AppSettings.shared.walkKmh
        var platforms = Set<String>()
        if let id = to.stationId { platforms = Set(await StopsSnapshotStore.shared.station(id)?.platforms.map(\.stopId) ?? []) }
        var seen = [model.journey]
        for ask in [false, true] {
            let j = model.journey
            guard let start = j.restFrom(at, Date()) else { return }
            var q = JourneyQuery(from: start.from, to: goal)
            q.settings.walkKmh = walkKmh
            q.fromStops = Set([start.from.stopId].compactMap { $0 })
            q.toStops = platforms
            q.walks = await WalkRouter.shared.known(from: start.from, to: goal)
            let list = await ScheduleStore.shared.rest(q, departAt: start.departAt, without: start.gone ? j.ride(at: at) : nil, seen: seen, ask: ask)
            guard !Task.isCancelled else { return }
            // (the way it already goes may be among them, and isn't listed)
            let same = j.restId(at)
            found(list.filter { $0.id != same }.map { Way(rest: $0, whole: j.with(rest: $0, at: at, Date())) })
            seen += list
        }
    }

    func take(_ way: Way, for old: JourneyViewModel) {
        guard model === old else { return }
        change(way.whole)
    }
}
