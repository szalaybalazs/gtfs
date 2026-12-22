//
//  JourneyAwake.swift
//  timetable
//
//  Keeps the app running while a journey is under way (T-71), as navigation apps do: with the position asked for in the
//  background iOS doesn't put the app to sleep, so the live times keep coming, the lock screen stays right and a change that
//  turns risky or missed is warned about (ActiveJourney.warn). No server and no AWS cost; it costs battery, and iOS shows its
//  location mark. Kilometres are near enough, so that iOS can answer from the phone masts with the GPS off. Only with "While Using the App" allowed and only if begun with the app in front: otherwise the journey is
//  as before, brought up to date when iOS wakes the app. The position itself isn't used.
//

import CoreLocation

@MainActor
final class JourneyAwake: NSObject, CLLocationManagerDelegate {
    static let shared = JourneyAwake()
    private let manager = CLLocationManager()
    private var wanted = false, on = false
    /// The app is not in front: nothing is drawn, so nothing is asked that only the screen needs
    private(set) var behind = false
    /// The app is kept awake now: what it alone can keep right on the lock screen may be shown (JourneyActivity's countdown)
    var running: Bool { on }

    override init() {
        super.init()
        manager.delegate = self
        // (as coarse as it gets and rarely told: it is only there to stay awake. A hundred metres kept the GPS on all the way)
        manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        manager.distanceFilter = 3000
        manager.pausesLocationUpdatesAutomatically = false
        manager.activityType = .other
    }

    /// A journey began or ended
    func set(_ journey: Bool) {
        wanted = journey
        sync()
    }

    /// In front again: begun in the background (iOS woke the app) it didn't count, so it is begun anew
    func front() {
        behind = false
        Task { await ScheduleStore.shared.setSlow(false) }
        if on { manager.stopUpdatingLocation(); on = false }
        sync()
    }

    func back() {
        behind = true
        Task { await ScheduleStore.shared.setSlow(true) }
    }

    private func sync() {
        let want = wanted && [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus)
        guard want != on else { return }
        on = want
        if want {
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
        } else {
            manager.stopUpdatingLocation()
            manager.allowsBackgroundLocationUpdates = false
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {}
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { Task { @MainActor in sync() } }
}
