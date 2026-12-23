//
//  Reminders.swift
//  timetable
//
//  "Leave now" notifications: one per departure, sent so many minutes before it. The minutes picked are remembered for the
//  place you were at and the stop, and offered there the next time.
//

import CoreLocation
import Foundation
import MapKit
import Observation
import UIKit
import UserNotifications

@MainActor
@Observable
final class Reminders: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Reminders()

    struct Item: Codable, Identifiable, Equatable {
        let id: String
        let stopId: String
        let departure: Date
        let minutes: Int
        var leaveAt: Date { departure.addingTimeInterval(-Double(minutes) * 60) }
    }
    private struct Habit: Codable { let lat: Double, lon: Double, stopId: String, minutes: Int }

    private(set) var items: [Item] = []
    private var habits: [Habit] = []
    private static let itemsKey = "leave-reminders", habitsKey = "leave-habits"
    /// "The same place": within this many metres
    private static let nearby = 250.0

    override init() {
        super.init()
        let d = UserDefaults.standard
        items = (d.data(forKey: Self.itemsKey).flatMap { try? JSONDecoder().decode([Item].self, from: $0) } ?? []).filter { $0.leaveAt > Date() }
        habits = d.data(forKey: Self.habitsKey).flatMap { try? JSONDecoder().decode([Habit].self, from: $0) } ?? []
    }

    static func allowed() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    static func id(_ d: Departure) -> String { "leave-\(d.id)" }
    func item(_ d: Departure) -> Item? { items.first { $0.id == Self.id(d) && $0.leaveAt > Date() } }
    func any(at stopIds: Set<String>) -> Bool { items.contains { stopIds.contains($0.stopId) && $0.leaveAt > Date() } }

    /// False when notifications are not allowed for the app.
    func set(_ d: Departure, stop: String, minutes: Int) async -> Bool {
        guard await Self.allowed() else { return false }
        let content = UNMutableNotificationContent()
        content.title = tr("Time to leave")
        content.body = [d.route?.shortName, d.headsign].compactMap { $0 }.joined(separator: " ") + " · " + tr("\(TimeFormat.clock(d.time)) from \(stop)")
        content.sound = .default
        content.interruptionLevel = .timeSensitive
        content.userInfo = ["url": TripTarget(tripId: d.tripId, serviceDate: d.serviceDate, from: d.stopId).url.absoluteString]
        let item = Item(id: Self.id(d), stopId: d.stopId, departure: d.time, minutes: minutes)
        let seconds = item.leaveAt.timeIntervalSinceNow
        guard seconds > 1 else { return true }
        do { try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: item.id, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false))) }
        catch { return false }
        items = items.filter { $0.id != item.id && $0.leaveAt > Date() } + [item]
        save()
        return true
    }

    func cancel(_ d: Departure) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.id(d)])
        items.removeAll { $0.id == Self.id(d) }
        save()
    }

    // MARK: How long it takes

    private static func metres(_ a: CLLocationCoordinate2D, _ lat: Double, _ lon: Double) -> Double {
        CLLocation(latitude: a.latitude, longitude: a.longitude).distance(from: CLLocation(latitude: lat, longitude: lon))
    }

    /// The minutes picked last time from about here to this stop
    func habit(from here: CLLocationCoordinate2D, stopId: String) -> Int? {
        habits.last { $0.stopId == stopId && Self.metres(here, $0.lat, $0.lon) < Self.nearby }?.minutes
    }

    func remember(_ minutes: Int, from here: CLLocationCoordinate2D, stopId: String) {
        habits.removeAll { $0.stopId == stopId && Self.metres(here, $0.lat, $0.lon) < Self.nearby }
        habits = habits.suffix(199) + [Habit(lat: here.latitude, lon: here.longitude, stopId: stopId, minutes: minutes)]
        save()
    }

    /// Minutes on foot at your pace: along Apple's walking route, else 1.3 times the straight line (as the planner counts).
    static func walk(from here: CLLocationCoordinate2D, to stop: CLLocationCoordinate2D, kmh: Double) async -> Int {
        let request = MKDirections.Request()
        request.source = MKMapItem(placemark: MKPlacemark(coordinate: here))
        request.destination = MKMapItem(placemark: MKPlacemark(coordinate: stop))
        request.transportType = .walking
        let straight = metres(here, stop.latitude, stop.longitude)
        // Further than anyone walks: not worth asking
        let route = straight < 10_000 ? (try? await MKDirections(request: request).calculate())?.routes.first?.distance : nil
        return max(1, Int(((route ?? straight * 1.3) / (kmh / 3.6) / 60).rounded(.up)))
    }

    private func save() {
        UserDefaults.standard.set(try? JSONEncoder().encode(items), forKey: Self.itemsKey)
        UserDefaults.standard.set(try? JSONEncoder().encode(habits), forKey: Self.habitsKey)
    }

    // MARK: Notifications

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .sound] }

    /// A tapped notification opens its trip.
    /// (with the handler, not `async`: that one told UIKit it was done from a background thread, and UIKit ends the app for it;
    /// crash on the phone, 2026-12-21)
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo, action = response.actionIdentifier
        let link = info["url"] as? String, ways = info["ways"] as? String, trip = info["trip"] as? String
        DispatchQueue.main.async {
            if action == ActiveJourney.caughtAction {
                Task { @MainActor in
                    await ActiveJourney.shared.caughtFromWarning(trip: trip)
                    done()
                }
                return
            }
            // (a journey's warning: its button goes straight to the other ways on)
            if let text = action == ActiveJourney.waysAction ? ways : link, let url = URL(string: text) { UIApplication.shared.open(url) }
            done()
        }
    }
}
