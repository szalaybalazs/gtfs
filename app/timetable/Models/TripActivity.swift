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
