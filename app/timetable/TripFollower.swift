//
//  TripFollower.swift
//  timetable
//
//  Follows one trip as a Live Activity. The clocks on it run by themselves; its times are brought up to date while the app
//  is awake, and in the background as often as iOS allows (no push messages: they would need a server of their own).
//

import ActivityKit
import BackgroundTasks
import Foundation
import Observation
import TimetableAPI
import UserNotifications

@MainActor
@Observable
final class TripFollower {
    static let shared = TripFollower()
    static let refreshTask = "com.actegon.budapestgone.follow"

    struct Followed: Codable, Equatable {
        let tripId: String, serviceDate: String
        let from: String?
        /// The stop to get off at; the trip's last one unless chosen
        var to: String?
    }
    private(set) var followed: Followed?
    /// Live Activities are switched off for the app in iOS's settings
    private(set) var refused = false

    private var loop: Task<Void, Never>?
    private static let key = "followed-trip"
    private static let alertId = "get-off"
    private var activity: Activity<TripActivityAttributes>? { Activity<TripActivityAttributes>.activities.first { $0.activityState == .active || $0.activityState == .stale } }

    func follows(_ t: TripTarget) -> Bool { followed?.tripId == t.tripId && followed?.serviceDate == t.serviceDate }

    /// At launch: the activity goes on from where it was, unless it was swiped away or the trip is over.
    func restore() {
        guard followed == nil, let d = UserDefaults.standard.data(forKey: Self.key), let f = try? JSONDecoder().decode(Followed.self, from: d) else { return }
        guard activity != nil else { save(nil); return }
        followed = f
        run()
    }

    func start(_ trip: Trip, from: String?, to: String?) async {
        refused = !ActivityAuthorizationInfo().areActivitiesEnabled
        let f = Followed(tripId: trip.tripId, serviceDate: trip.serviceDate, from: from, to: to)
        guard !refused, let line = trip.route, let state = Self.state(trip, f, now: Foundation.Date()) else { return }
        for a in Activity<TripActivityAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
        let attributes = TripActivityAttributes(line: line, headsign: trip.headsign ?? trip.stops.last?.name ?? "", tripId: trip.tripId, serviceDate: trip.serviceDate, from: from)
        guard (try? Activity.request(attributes: attributes, content: .init(state: state, staleDate: state.changesAt))) != nil else { refused = true; return }
        save(f)
        forgetReminder()
        if to != nil { await remind(trip, f) }
        run()
    }

    func getOff(at stopId: String, _ trip: Trip) async {
        guard var f = followed else { return }
        f.to = stopId
        save(f)
        forgetReminder()
        await push(trip)
        await remind(trip, f)
    }

    func dismissRefusal() { refused = false }

    func stop() async {
        loop?.cancel()
        save(nil)
        forgetReminder()
        for a in Activity<TripActivityAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
    }

    /// The one set for another stop or trip
    private func forgetReminder() { UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.alertId]) }

    private func save(_ f: Followed?) {
        followed = f
        UserDefaults.standard.set(f.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.key)
    }

    private func run() {
        loop?.cancel()
        loop = Task {
            while !Task.isCancelled, followed != nil {
                await update()
                try? await Task.sleep(for: .seconds(pace))
            }
        }
    }

    /// Seconds between two updates: more often as the next thing to do (boarding, then getting off) comes closer. iOS stops
    /// this loop with the app, so nothing is asked while the screen is off; coming back to the app asks at once.
    private var pace: TimeInterval {
        guard let left = activity?.content.state.changesAt.timeIntervalSinceNow else { return 30 }
        return left > 600 ? 60 : left > 300 ? 30 : left > 120 ? 20 : 10
    }

    /// The trip's newest times on the activity; ends it once you are there.
    func update() async {
        guard let f = followed else { return }
        guard let a = activity else { await stop(); return } // swiped away
        // (one last told before you boarded may run later than it knew: only well after its time)
        if a.content.state.alightAt.addingTimeInterval(a.content.state.waiting ? 30 * 60 : 0) < Foundation.Date() { await stop(); return }
        guard let data = try? await Network.shared.fetch(TripQuery(id: f.tripId, serviceDate: .some(f.serviceDate))), let trip = data.trip.map(Trip.init), followed == f else { return }
        await push(trip)
        if f.to != nil { await remind(trip, f) }
    }

    private func push(_ trip: Trip) async {
        guard let f = followed, let state = Self.state(trip, f, now: Foundation.Date()) else { return }
        if state.alightAt < Foundation.Date() { await stop(); return }
        await activity?.update(.init(state: state, staleDate: state.changesAt))
    }

    /// Asks iOS to wake the app now and then while a trip is followed (it decides when).
    func scheduleRefresh() {
        guard followed != nil else { return }
        let r = BGAppRefreshTaskRequest(identifier: Self.refreshTask)
        // Halfway to the next change, but not more often than every minute (iOS decides, and is rarely that quick)
        let left = activity?.content.state.changesAt.timeIntervalSinceNow ?? 600
        r.earliestBeginDate = Foundation.Date().addingTimeInterval(min(5 * 60, max(60, left / 2)))
        try? BGTaskScheduler.shared.submit(r)
    }

    private static func ends(_ trip: Trip, _ f: Followed) -> (from: Int, to: Int)? {
        guard trip.stops.count > 1 else { return nil }
        let from = trip.stops.firstIndex { $0.stopId == f.from } ?? 0
        let to = trip.stops.lastIndex { $0.stopId == f.to } ?? trip.stops.count - 1
        return to > from ? (from, to) : nil
    }

    /// Whether there is anything to follow: a ride still ahead from that stop
    static func canFollow(_ trip: Trip, from: String?, to: String?) -> Bool {
        ends(trip, Followed(tripId: trip.tripId, serviceDate: trip.serviceDate, from: from, to: to)).map { trip.stops[$0.to].arrival > Foundation.Date() } ?? false
    }

    static func state(_ trip: Trip, _ f: Followed, now: Foundation.Date) -> TripActivityAttributes.ContentState? {
        guard let (from, to) = ends(trip, f) else { return nil }
        let a = trip.stops[from], b = trip.stops[to]
        return .init(board: a.name, boardAt: a.departure, alight: b.name, alightAt: max(b.arrival, a.departure.addingTimeInterval(1)), stops: to - from,
                     delay: latestDelay(trip.stops, now: now), waiting: a.departure > now, updated: now)
    }

    /// "Get off at the next stop" as the vehicle leaves the one before it.
    private func remind(_ trip: Trip, _ f: Followed) async {
        guard let (from, to) = Self.ends(trip, f), to - from > 1, await Reminders.allowed() else { return }
        let seconds = trip.stops[to - 1].departure.timeIntervalSinceNow
        let center = UNUserNotificationCenter.current()
        guard seconds > 1 else { return } // already sent, or too late to
        let content = UNMutableNotificationContent()
        content.title = tr("Get off at the next stop")
        content.body = trip.stops[to].name
        content.sound = .default
        content.interruptionLevel = .timeSensitive
        content.userInfo = ["url": TripTarget(tripId: f.tripId, serviceDate: f.serviceDate, from: f.from, to: f.to).url.absoluteString]
        try? await center.add(UNNotificationRequest(identifier: Self.alertId, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)))
    }
}
