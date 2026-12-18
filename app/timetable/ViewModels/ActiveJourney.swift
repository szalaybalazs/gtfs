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
    /// The whole journey is open over the page
    var open = false
    /// Counts up to bring the open sheet back to its first page
    private(set) var home = 0

    /// From outside the app: the app first, as it was left, then the sheet (opened while the app still appears, it showed a frame
    /// or two late). Already open, it stays and goes back to its first page.
    func show(after wait: Duration) {
        if open { home += 1; return }
        Task {
            try? await Task.sleep(for: wait)
            if model != nil { open = true }
        }
    }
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
        Task { await JourneyActivity.start() }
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

    /// On the lock screen too, the moment the app knows better
    func show() {
        guard model != nil else { return }
        Task { await JourneyActivity.update() }
    }

    /// Its live times while the bar is there; ends it a while after you have arrived
    func run(_ model: JourneyViewModel) async {
        await ScheduleStore.shared.loadPlanner()
        async let live: Void = model.run(walkKmh: AppSettings.shared.walkKmh)
        while !Task.isCancelled, self.model === model {
            if model.journey.arrival.addingTimeInterval(Self.over) < Date() { end(); break }
            await JourneyActivity.update()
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
        await JourneyActivity.update()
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
        var seen = [model.journey]
        for ask in [false, true] {
            let j = model.journey
            guard let start = j.restFrom(at, Date()), let q = await query(from: start.from) else { return }
            let list = await ScheduleStore.shared.rest(q, departAt: start.departAt, without: start.gone ? j.ride(at: at) : nil, seen: seen, ask: ask)
            guard !Task.isCancelled else { return }
            // (the way it already goes may be among them, and isn't listed)
            let same = j.restId(at)
            found(list.filter { $0.id != same }.map { Way(rest: $0, whole: j.with(rest: $0, at: at, Date())) })
            seen += list
        }
    }

    /// The vehicles before the one at `at`, `shown` of them counted back from it: those that have left and those that haven't
    /// yet, as `ways`; `more`: there are sooner ones
    func earlier(_ model: JourneyViewModel, at: Int, others: [Way], shown: Int, found: (_ left: [Way], _ ahead: [Way], _ more: Bool) -> Void) async {
        var seen = [model.journey] + others.map(\.rest)
        for ask in [false, true] {
            let j = model.journey
            guard let from = j.ride(at: at)?.from, let q = await query(from: from) else { return }
            let (list, more) = await ScheduleStore.shared.earlier(q, j, at: at, others: others.map(\.rest), seen: seen, ask: ask, shown: shown)
            guard !Task.isCancelled else { return }
            func ways(_ left: Bool) -> [Way] { list.filter { $0.left == left }.map { Way(rest: $0.rest, whole: j.with(rest: $0.rest, at: at, Date())) } }
            found(ways(true), ways(false), more)
            seen += list.map(\.rest)
        }
    }

    /// The question a plan from here to the destination is
    private func query(from: JourneyPoint) async -> JourneyQuery? {
        guard let to else { return nil }
        let goal = JourneyPoint(name: to.name, lat: to.lat, lon: to.lon)
        var q = JourneyQuery(from: from, to: goal)
        q.settings.walkKmh = AppSettings.shared.walkKmh
        q.fromStops = Set([from.stopId].compactMap { $0 })
        if let id = to.stationId { q.toStops = Set(await StopsSnapshotStore.shared.station(id)?.platforms.map(\.stopId) ?? []) }
        q.walks = await WalkRouter.shared.known(from: from, to: goal)
        return q
    }

    func take(_ way: Way, for old: JourneyViewModel) {
        guard model === old else { return }
        change(way.whole)
    }
}
