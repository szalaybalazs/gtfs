//
//  LocationManager.swift
//  timetable
//

import CoreLocation

/// One-shot location lookup, shared: callers wait for the same request, and a fix a few seconds old is reused,
/// so the one asked for at launch is ready for the screens. Returns nil when permission is denied or the lookup fails.
/// Always answers: a fix that doesn't come in 8 s gives the last one (under 2 min old) or nil.
@MainActor
final class LocationManager: NSObject, CLLocationManagerDelegate {
    static let shared = LocationManager()
    private static let maxAge: TimeInterval = 15
    private let manager = CLLocationManager()
    private var waiting: [CheckedContinuation<CLLocationCoordinate2D?, Never>] = []
    private var last: CLLocation?
    private var timeout: Task<Void, Never>?

    /// The last position this device had, kept between launches: where the map opens until a new fix comes.
    private static let lastKey = "last-position"
    var lastKnown: CLLocationCoordinate2D? {
        // Not `manager.location`: that asks the location service and waits for it, on the main thread
        if let last { return last.coordinate }
        guard let p = UserDefaults.standard.array(forKey: Self.lastKey) as? [Double], p.count == 2 else { return nil }
        return CLLocationCoordinate2D(latitude: p[1], longitude: p[0])
    }

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    }

    enum Access { case undecided, allowed, refused }
    var access: Access {
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways: .allowed
        case .notDetermined: .undecided
        default: .refused
        }
    }

    func currentLocation() async -> CLLocationCoordinate2D? {
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            if let last, -last.timestamp.timeIntervalSinceNow < Self.maxAge { return last.coordinate }
        default: break
        }
        return await withCheckedContinuation { continuation in
            waiting.append(continuation)
            guard waiting.count == 1 else { return }
            switch manager.authorizationStatus {
            case .notDetermined:
                manager.requestWhenInUseAuthorization() // answer arrives in didChangeAuthorization
                expire(after: 60) // the prompt may never be answered
            case .authorizedWhenInUse, .authorizedAlways:
                request()
            default:
                finish(nil)
            }
        }
    }

    private func request() {
        manager.requestLocation()
        expire(after: 8)
    }

    private func expire(after seconds: Double) {
        timeout?.cancel()
        timeout = Task {
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            let recent = manager.location.flatMap { -$0.timestamp.timeIntervalSinceNow < 120 ? $0 : nil }
            let authorized = [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus)
            finish(authorized ? recent?.coordinate : nil)
        }
    }

    private func finish(_ location: CLLocationCoordinate2D?) {
        timeout?.cancel()
        timeout = nil
        let callers = waiting
        waiting = []
        for caller in callers { caller.resume(returning: location) }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            guard !waiting.isEmpty else { return }
            switch status {
            case .authorizedWhenInUse, .authorizedAlways: request()
            case .notDetermined: break
            default: finish(nil)
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let location = locations.last
        Task { @MainActor in
            last = location
            if let c = location?.coordinate { UserDefaults.standard.set([c.longitude, c.latitude], forKey: Self.lastKey) }
            finish(location?.coordinate)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in finish(nil) }
    }
}
