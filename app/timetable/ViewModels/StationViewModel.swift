//
//  StationViewModel.swift
//  timetable
//

import Foundation
import Observation
import TimetableAPI

@MainActor
@Observable
final class StationViewModel {
    private(set) var station: Station?
    private(set) var state: LoadState = .idle

    private let client: GraphQLClient

    init(client: GraphQLClient = Network.shared) {
        self.client = client
    }

    /// `from`: a stop of the group. A favourite saved long ago can hold a group id that no longer exists (seen 2026-12-19:
    /// "MERGED_F01013", its card full of departures, its page "Stop not found"): the stop still finds its group.
    func load(id: String, from: String? = nil) async {
        // The stored stops snapshot answers at once, offline too; the API only for what it doesn't have
        var local = await StopsSnapshotStore.shared.station(id)
        if local == nil, let from { local = await StopsSnapshotStore.shared.station(from) }
        if let local {
            station = local
            state = .idle
            return
        }
        state = .loading
        do {
            var found = try await client.fetch(StationQuery(id: id)).station
            if found == nil, let from, from != id { found = try await client.fetch(StationQuery(id: from)).station }
            guard !Task.isCancelled else { return }
            guard let station = found else { state = .failed(tr("Stop not found.")); return }
            self.station = Station(station)
            state = .idle
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            state = .failure(error)
        }
    }
}
