//
//  TripActivity.swift
//  timetable
//
//  The Live Activity of a followed trip: what the app tells the lock screen and the Dynamic Island. In both targets.
//

import ActivityKit
import Foundation

struct TripActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var board: String
        var boardAt: Date
        var alight: String
        var alightAt: Date
        /// Stops from boarding to getting off
        var stops: Int
        /// Seconds late; nil: nothing live is known
        var delay: Int?
        /// Not left your stop yet when this was sent. Nothing updates the activity while the app is asleep, but the system
        /// draws it again at its stale date, which is the time of the next change: leaving, then arriving.
        var waiting: Bool
        /// When these times were asked for
        var updated: Date
    }

    let line: LineRef
    let headsign: String
    let tripId: String
    let serviceDate: String
    let from: String?
}

extension TripActivityAttributes.ContentState {
    enum Phase { case waiting, riding, arrived }
    func phase(stale: Bool) -> Phase { waiting ? (stale ? .riding : .waiting) : stale ? .arrived : .riding }
    /// When what is shown stops being true
    var changesAt: Date { waiting ? boardAt : alightAt }
}

/// The started journey (T-71) on the lock screen. Asleep, the app can't move it on from step to step; the system draws it again
/// once, at the stale date, which is when the first step ends: then the second one shows. The line under them (every vehicle
/// still ahead with its time) stays true for longer.
struct JourneyActivityAttributes: ActivityAttributes {
    struct Step: Codable, Hashable {
        enum Kind: String, Codable { case leave, board, ride, walk }
        let kind: Kind
        /// The vehicle to take or on; nil: only walking
        let line: LineRef?
        let headsign: String?
        /// Where to be: the stop it leaves from, the one to get off at, the destination
        let place: String
        let until: Date
        /// Seconds late; nil: nothing live is known
        let delay: Int?
    }
    struct Ride: Codable, Hashable { let line: LineRef; let departure: Date }
    struct ContentState: Codable, Hashable {
        /// What to do now, then what comes after it; empty: you are there
        var steps: [Step]
        /// The vehicles still to board
        var rides: [Ride]
        var arrival: Date
        var destination: String
        /// What is wrong further on, in words; `risky`: only tight
        var trouble: String?
        var risky: Bool
        var updated: Date?
    }
}
