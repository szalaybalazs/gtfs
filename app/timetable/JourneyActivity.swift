//
//  JourneyActivity.swift
//  timetable
//
//  The started journey's Live Activity (T-71; its looks: BudapestGONEWidgets/JourneyActivityWidget.swift). Brought up to date
//  while the app is awake, and in the background as often as iOS allows, as the followed trip's (TripFollower).
//

import ActivityKit
import Foundation

@MainActor
enum JourneyActivity {
    private typealias Live = Activity<JourneyActivityAttributes>
    private static var current: Live? { Live.activities.first { $0.activityState == .active || $0.activityState == .stale } }

    /// One after the other: started, changed and ended from several places, they must not overtake each other. Each takes the
    /// journey as it is when its turn comes; ended by then, nothing comes back.
    private static var last: Task<Void, Never>?
    private static func inTurn(_ work: @escaping @MainActor () async -> Void) async {
        let before = last
        let mine = Task {
            await before?.value
            await work()
        }
        last = mine
        await mine.value
    }

    static func start() async { await inTurn { if let j = ActiveJourney.shared.model?.journey { await begin(j) } } }
    static func update() async { await inTurn { if let j = ActiveJourney.shared.model?.journey { await change(j) } } }
    static func end() async { await inTurn { await clear() } }

    private static func begin(_ j: Journey) async {
        await clear()
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        // One thing to follow at a time
        await TripFollower.shared.stop()
        if (try? Live.request(attributes: .init(), content: content(j))) != nil { UserDefaults.standard.set(install, forKey: "journey-activity-install") }
    }

    /// Where this build is installed: another place after every install
    private static var install: String { Bundle.main.bundlePath }

    /// Swiped away, it stays away. iOS also ends it when a new build is installed: then it comes back
    private static func change(_ j: Journey) async {
        guard let a = current else {
            if UserDefaults.standard.string(forKey: "journey-activity-install") != install { await begin(j) }
            return
        }
        let new = content(j)
        if worthTelling(a.content.state, new.state) { await a.update(new) }
    }

    /// Every update is drawn anew by the widget and the system, on a locked phone too. Live times move by a few seconds at nearly
    /// every look: that alone is told only near the step's end, where it shows.
    private static func worthTelling(_ old: JourneyActivityAttributes.ContentState, _ new: JourneyActivityAttributes.ContentState) -> Bool {
        guard old != new else { return false }
        guard let a = old.steps.first, let b = new.steps.first, old.steps.count == new.steps.count else { return true }
        if min(a.until, b.until).timeIntervalSinceNow < 180 { return true }
        // The same but for the times?
        var same = new
        same.arrival = old.arrival
        same.steps = zip(old.steps, new.steps).map { o, n in .init(kind: n.kind, line: n.line, headsign: n.headsign, place: n.place, until: o.until, terminus: n.terminus) }
        guard same == old else { return true }
        return zip(old.steps, new.steps).contains { abs($0.until.timeIntervalSince($1.until)) >= 20 }
            || TimeFormat.clock(old.arrival) != TimeFormat.clock(new.arrival)
    }

    private static func clear() async { for a in Live.activities { await a.end(nil, dismissalPolicy: .immediate) } }

    /// Where it goes only: BKK's "Alkotás utca ► Hűvösvölgy" (via, then the destination) is too long for the lock screen (owner, 2026-12-18)
    private static func short(_ headsign: String?) -> String? {
        guard let h = headsign, let r = h.range(of: "►") else { return headsign }
        let end = h[r.upperBound...].trimmingCharacters(in: .whitespaces)
        return end.isEmpty ? h : end
    }

    private static func content(_ j: Journey) -> ActivityContent<JourneyActivityAttributes.ContentState> {
        let state = state(j, now: Date())
        // (a vehicle you won't catch: nothing follows by itself)
        return .init(state: state, staleDate: state.steps.count == 1 && state.trouble != nil && !state.risky ? nil : state.steps.first?.until)
    }

    private static func state(_ j: Journey, now: Date) -> JourneyActivityAttributes.ContentState {
        let at = j.step(now), end = j.destination
        func step(_ kind: JourneyActivityAttributes.Step.Kind, _ r: Journey.Ride?, _ place: String, _ until: Date) -> JourneyActivityAttributes.Step {
            .init(kind: kind, line: r?.line, headsign: short(r?.headsign), place: place, until: until, terminus: kind == .ride && r?.terminus == true)
        }
        var steps: [JourneyActivityAttributes.Step] = []
        func ahead(from i: Int, boarded: Bool) {
            for (k, leg) in j.legs.enumerated() where k >= i {
                guard case .ride(let r) = leg else { continue }
                if k > i || !boarded {
                    steps.append(step(.board, r, r.from.name ?? "", r.departure))
                }
                steps.append(step(.ride, r, r.to.name ?? "", r.arrival))
            }
            if j.arrival > steps.last?.until ?? now { steps.append(step(.walk, nil, end, j.arrival)) }
        }
        switch at.step {
        // Not when to leave: when the vehicle leaves from its stop, and how long until then (owner, 2026-12-18)
        case .leave(let i, let r?, _), .board(let i, let r, _):
            ahead(from: i, boarded: false)
            if let t = at.trouble, t.at == i, t.kind != .risky { steps = [step(.board, r, r.from.name ?? "", r.departure)] }
        case .leave(_, nil, _): steps.append(step(.walk, nil, end, j.arrival))
        case .ride(let i, _, _): ahead(from: i, boarded: true)
        case .walk(let until): steps.append(step(.walk, nil, end, until))
        case .there: break
        }
        let now = at.step.ride, rides = j.rides.filter { r in now.map { r.departure >= $0.departure } ?? false }.map(\.line)
        // (an activity holds 4 KB: the first two steps are all that is ever drawn)
        return .init(steps: Array(steps.prefix(2)), rides: Array(rides.prefix(5)), arrival: j.arrival, destination: end,
                     trouble: at.trouble?.text(chip: true), risky: at.trouble?.kind == .risky, troubleWord: at.trouble?.word, countdown: countdown(steps.first))
    }

    /// When the step on the lock screen ends; nil where it has no countdown
    static func ends(_ step: JourneyStep) -> Date? {
        switch step {
        case .leave(_, let r, _): r?.departure
        case .board(_, let r, _): r.departure
        case .ride(_, let r, _): r.arrival
        case .walk, .there: nil
        }
    }

    /// How long before a step's end the countdown changes its form: the app looks then (ActiveJourney.run)
    static let turns: [TimeInterval] = [120, nowS]
    private static let nowS: TimeInterval = 10

    /// Whole hours from two hours up, half minutes under three, seconds under two, "now" at the end: what the system's countdown
    /// can't change to by itself is told only while the app is kept awake. A walk has none.
    private static func countdown(_ step: JourneyActivityAttributes.Step?) -> String? {
        guard let step, step.kind != .walk else { return nil }
        let s = step.until.timeIntervalSinceNow
        // (nobody will be there to go over to seconds: they run from the start, or the last minute would read "0 min")
        guard JourneyAwake.shared.running else { return s > 0 && s < 3600 ? "s" : nil }
        if s >= 2 * 3600 { return "h" }
        if s >= 180 || s <= 0 { return nil }
        if s <= nowS + 0.5 { return "now" }
        if s <= 120.5 { return "s" }
        // (behind, the app looks only now and then: half minutes would stand still)
        if JourneyAwake.shared.behind { return nil }
        let c = Countdown.upcoming(s)
        return [c.value, c.unit].compactMap { $0 }.joined(separator: " ")
    }
}
