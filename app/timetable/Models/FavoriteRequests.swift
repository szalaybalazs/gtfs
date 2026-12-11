//
//  FavoriteRequests.swift
//  timetable
//
//  What a favourite asks the server for and where it opens; used by the favourite cards and the widgets.
//

import Foundation

extension Favorite {
    var departureStopIds: [String] {
        switch kind {
        case .lines, .station: return stopIds ?? []   // a station: its saved platforms (the card swaps in the current ones)
        default: return stopId.map { [$0] } ?? []
        }
    }

    var departureRouteIds: [String]? {
        switch kind {
        case .lineStop: return route.map { [$0.routeId] }
        case .lines: return (routes ?? []).map(\.routeId)
        default: return nil
        }
    }

    /// `longer` asks for more departures (a widget that stays on screen for a while).
    func makeRequest(longer: Bool = false) -> DeparturesRequest {
        DeparturesRequest(stopIds: departureStopIds, routeIds: departureRouteIds,
                          limit: kind == .stop || kind == .station ? 40 : kind == .lines ? 30 : longer ? 16 : 8,
                          hours: 6, atLeast: 3) // limit caps the count; a rare line still reaches its next departures
    }

    var departuresRequest: DeparturesRequest { makeRequest() }

    var stationTarget: StationTarget {
        switch kind {
        case .lines: return StationTarget(stationId: stationId ?? "", from: from, lines: departureRouteIds ?? [])
        case .lineStop: return StationTarget(stationId: stationId ?? "", from: stopId, lines: departureRouteIds ?? [])
        case .station: return StationTarget(stationId: stationId ?? "")   // the plain stop group page, no line filter
        default: return StationTarget(stationId: stationId ?? "", from: stopId)
        }
    }
}
