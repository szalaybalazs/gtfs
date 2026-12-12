//
//  EarlierButton.swift
//  timetable
//
//  "Earlier" on a departures card (a stop's and a line's page): the list starts one departure sooner per tap
//  (web: AfterFilter, shared/src/afterTime.ts `findEarlier`).
//

import SwiftUI

enum EarlierDeparture {
    enum Found { case at(Foundation.Date), none, failed }

    /// The last departure before what is on screen (a list starting at `start`), `.none` when nothing left in the 3 hours
    /// before it. The list already shows from 60 s before its start, so the search is before that; short windows first, so a
    /// busy stop group can't hit the row limit and skip the real predecessor.
    static func find(stopIds: [String], routeIds: [String]?, before start: Foundation.Date, arrivals: Bool) async -> Found {
        let edge = start.addingTimeInterval(-60)
        for minutes in [15, 60, 180] {
            let from = edge.addingTimeInterval(-Double(minutes) * 60)
            guard let list = try? await DeparturesViewModel.fetch(DeparturesRequest(
                stopIds: stopIds, routeIds: routeIds, limit: 200, after: from, arrivals: arrivals,
                hours: (minutes + 59) / 60), client: Network.shared) else { return .failed }
            if let last = list.map(\.departure).filter({ $0 < edge }).max() { return .at(last) }
        }
        return .none
    }
}

/// A one-shot, not a toggle, so no pill at rest: it lights up while `load` runs, then fades back.
struct EarlierButton: View {
    let load: () async -> Void
    @State private var busy = false
    @State private var flash = false

    var body: some View {
        Button {
            guard !busy else { return }
            busy = true
            flash = true
            Task {
                await load()
                busy = false
                withAnimation(.easeOut(duration: 0.6)) { flash = false }
            }
        } label: {
            Text("Earlier")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(flash ? Color.white : Theme.accent)
                .padding(.horizontal, 10).padding(.vertical, 2)
                .background(Theme.accent.opacity(flash ? 1 : 0), in: Capsule())
        }
        .buttonStyle(.plain)
        // No .disabled: it dims the label while loading, which flickered against the flash (taps while busy are ignored)
    }
}
