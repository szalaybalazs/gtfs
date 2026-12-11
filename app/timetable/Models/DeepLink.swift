//
//  DeepLink.swift
//  timetable
//
//  budapestgone://station?id=…&from=…&lines=a,b: how the widgets open a stop page in the app;
//  budapestgone://trip?id=…&date=…&from=…&to=…: a Live Activity or a notification, its trip.
//

import Foundation

extension StationTarget {
    var url: URL {
        var c = URLComponents()
        c.scheme = SharedDefaults.urlScheme
        c.host = "station"
        c.queryItems = [URLQueryItem(name: "id", value: stationId)]
            + (from.map { [URLQueryItem(name: "from", value: $0)] } ?? [])
            + (lines.isEmpty ? [] : [URLQueryItem(name: "lines", value: lines.joined(separator: ","))])
        return c.url ?? URL(string: "\(SharedDefaults.urlScheme)://")!
    }

    init?(url: URL) {
        guard url.scheme == SharedDefaults.urlScheme, url.host == "station",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let id = items.first(where: { $0.name == "id" })?.value, !id.isEmpty else { return nil }
        self.init(
            stationId: id,
            from: items.first(where: { $0.name == "from" })?.value,
            lines: items.first(where: { $0.name == "lines" })?.value?.split(separator: ",").map(String.init) ?? [])
    }
}

extension TripTarget {
    var url: URL {
        var c = URLComponents()
        c.scheme = SharedDefaults.urlScheme
        c.host = "trip"
        c.queryItems = [URLQueryItem(name: "id", value: tripId), URLQueryItem(name: "date", value: serviceDate)]
            + (from.map { [URLQueryItem(name: "from", value: $0)] } ?? []) + (to.map { [URLQueryItem(name: "to", value: $0)] } ?? [])
        return c.url ?? URL(string: "\(SharedDefaults.urlScheme)://")!
    }

    init?(url: URL) {
        guard url.scheme == SharedDefaults.urlScheme, url.host == "trip",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let id = items.first(where: { $0.name == "id" })?.value, let date = items.first(where: { $0.name == "date" })?.value else { return nil }
        self.init(tripId: id, serviceDate: date, from: items.first { $0.name == "from" }?.value, to: items.first { $0.name == "to" }?.value)
    }
}
