//
//  VehicleFinderView.swift
//  timetable
//
//  "Which one are you on?": the vehicles that move with the phone, the likeliest first; a tap says which (T-82). It never picks one itself.
//

import SwiftUI

struct VehicleFinderView: View {
    let pick: (PlanVehicle) -> Void
    @State private var finder = VehicleFinder()

    var body: some View {
        ScrollView {
            VStack(spacing: Theme.gap) {
                around
                if !finder.trains.isEmpty { metro.headedSection() }
            }
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle("Which one are you on?").navigationBarTitleDisplayMode(.inline)
        .task { await finder.run() }
    }

    @ViewBuilder private var around: some View {
        if finder.refused {
            note(tr("Your location isn’t available. Choose a starting place."))
        } else if !finder.found.isEmpty {
            Card {
                RowList(data: finder.found, id: \.id) { c in
                    row(c.vehicle, detail: c.known ? tr("\(c.metres) m from you") : tr("Not in the timetable"), likely: finder.sure && c.id == finder.found.first?.id)
                        .disabled(!c.known).opacity(c.known ? 1 : 0.45)
                }
            }
            .animation(.easeInOut(duration: 0.3), value: finder.found.map(\.id))
        } else if finder.failed {
            note(tr("Vehicles can’t be looked up right now."))
        } else if finder.looked {
            note(tr("No vehicle found at your position yet. It works best while moving."))
        } else {
            VStack(spacing: 0) {
                ProgressView().padding(.top, 24)
                note(tr("Comparing your position with the vehicles around you…"))
            }
        }
    }

    private var metro: some View {
        VStack(spacing: 0) {
            SectionTitle("On the metro")
            Card {
                RowList(data: finder.trains, id: \.id) { t in row(t.vehicle, detail: tr("Left \(t.stop) at \(TimeFormat.clock(t.left))"), likely: false) }
            }
        }
    }

    private func row(_ v: PlanVehicle, detail: String, likely: Bool) -> some View {
        Button { pick(v) } label: {
            HStack(spacing: 12) {
                LineBadge(line: v.line)
                VStack(alignment: .leading, spacing: 1) {
                    Text(v.headsign ?? "").font(.app(size: 17, weight: .medium)).lineLimit(2).multilineTextAlignment(.leading)
                    Text(detail).font(.app(size: 13)).monospacedDigit().foregroundStyle(Theme.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if likely {
                    Text("Most likely").font(.app(size: 12, weight: .semibold)).foregroundStyle(Theme.accent)
                        .padding(.horizontal, 8).padding(.vertical, 3).background(Theme.accent.opacity(0.12), in: Capsule())
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
        }
        .buttonStyle(RowButtonStyle())
    }

    private func note(_ text: String) -> some View {
        Text(text).foregroundStyle(Theme.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(24)
    }
}

/// In the top bar of a trip's page while it is under way: on to the planner with this vehicle as the start (T-81; an icon, owner, 2026-12-24).
struct OnBoardButton: View {
    let target: TripTarget
    let model: TripViewModel
    @Environment(\.tabSwitch) private var tabSwitch
    /// The timetable has the trip: a replacement run can't be planned from
    @State private var known = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 5)) { context in
            if known, let trip = model.trip, let line = trip.route ?? target.route {
                let phase = TripPhase(trip.stops, vehicle: model.vehicle, now: context.date)
                if phase.started, !phase.finished, trip.stops.first.map({ $0.departure <= context.date }) == true {
                    Button {
                        PlannerViewModel.shared.start(on: PlanVehicle(tripId: trip.tripId, serviceDate: trip.serviceDate, line: line, headsign: trip.headsign ?? trip.stops.last?.name))
                        tabSwitch.plan()
                    } label: {
                        Image(systemName: "arrow.triangle.turn.up.right.diamond").foregroundStyle(Color.primary)
                    }
                    .accessibilityLabel("I’m on it: where to?")
                }
            }
        }
        .task(id: target.tripId) { known = await ScheduleStore.shared.trip(target) != nil }
    }
}
