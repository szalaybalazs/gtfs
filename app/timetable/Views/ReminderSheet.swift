//
//  ReminderSheet.swift
//  timetable
//
//  "This walk takes 8 min, remind me 10 min before": sets a leave-now notification for a departure.
//

import SwiftUI
import CoreLocation

/// A departure a reminder can be set for, with the stop it leaves from.
struct ReminderOption: Identifiable, Hashable {
    let departure: Departure
    let stop: String
    let lat: Double?
    let lon: Double?
    var id: String { departure.id }
}

/// The bell in the top bar; filled while a reminder is set here.
struct ReminderButton: View {
    let options: [ReminderOption]
    @State private var sheet = false
    @State private var reminders = Reminders.shared

    var body: some View {
        if !options.isEmpty {
            let on = reminders.any(at: Set(options.map(\.departure.stopId)))
            Button { sheet = true } label: {
                Image(systemName: on ? "bell.fill" : "bell").foregroundStyle(on ? Theme.accent : Color.primary)
            }
            .accessibilityLabel("Leave reminder")
            .sheet(isPresented: $sheet) { ReminderSheet(options: options) }
        }
    }
}

private struct ReminderSheet: View {
    let options: [ReminderOption]
    @Environment(\.dismiss) private var dismiss
    @Environment(AppSettings.self) private var settings
    @State private var reminders = Reminders.shared
    @State private var chosen: ReminderOption?
    @State private var here: CLLocationCoordinate2D?
    @State private var walk: Int?
    @State private var minutes = 10
    /// The minutes offered; picking others is remembered for next time
    @State private var offered = 10
    @State private var touched = false
    @State private var refused = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    choose
                    VStack(spacing: 12) {
                        Card {
                            VStack(spacing: 0) {
                                HStack(spacing: 12) {
                                    Image(systemName: "figure.walk").foregroundStyle(Theme.accent).frame(width: 20)
                                    Text(walk.map { tr("About \($0) min walk to the stop") } ?? tr("Working out the walk…")).foregroundStyle(walk == nil ? Theme.secondary : .primary)
                                    Spacer(minLength: 0)
                                }
                                .font(.system(size: 17)).padding(16)
                                Rectangle().fill(Theme.separator).frame(height: 0.5).padding(.leading, 48)
                                Stepper(value: Binding(get: { minutes }, set: { minutes = $0; touched = true }), in: 1...120) {
                                    Text(tr("Remind me \(minutes) min before")).font(.system(size: 17, weight: .semibold)).monospacedDigit()
                                }
                                .padding(16)
                            }
                        }
                        if refused {
                            Text("Notifications are off for this app. Turn them on in Settings.").font(.system(size: 13)).foregroundStyle(Theme.late)
                        } else if let leave, leave < Date() {
                            Text("That time has passed: pick a later departure or fewer minutes.").font(.system(size: 13)).foregroundStyle(Theme.late)
                        }
                    }
                }
                .padding(16)
            }
            .background(Theme.canvas)
            .safeAreaInset(edge: .bottom) { action.padding(16) }
            .navigationTitle("Leave reminder").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .task {
            here = await LocationManager.shared.currentLocation()
            await estimate()
        }
    }

    private var leave: Date? { chosen.map { $0.departure.time.addingTimeInterval(-Double(minutes) * 60) } }
    private func isSet(_ o: ReminderOption) -> Bool { reminders.item(o.departure) != nil }

    /// The next departures; one already chosen (the trip page) is just named
    private var choose: some View {
        Card {
            RowList(data: Array(options.prefix(12)), id: \.id) { o in
                Button { chosen = o; if !touched { Task { await estimate() } } } label: {
                    HStack(spacing: 12) {
                        if let r = o.departure.route { LineBadge(line: r) }
                        Text(o.departure.headsign ?? "").font(.system(size: 17)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                        if let set = reminders.item(o.departure) {
                            Label("\(set.minutes)'", systemImage: "bell.fill").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.accent)
                        }
                        Text(TimeFormat.clock(o.departure.time)).font(.system(size: 17, weight: .semibold)).monospacedDigit()
                        if options.count > 1 {
                            Image(systemName: chosen?.id == o.id ? "checkmark.circle.fill" : "circle").foregroundStyle(chosen?.id == o.id ? Theme.accent : Theme.secondary.opacity(0.5))
                        }
                    }
                    .padding(.horizontal, 16).padding(.vertical, 12)
                }
                .buttonStyle(RowButtonStyle())
            }
        }
    }

    @ViewBuilder private var action: some View {
        let set = chosen.map(isSet) ?? false
        VStack(spacing: 8) {
            Button { Task { await save() } } label: {
                Text(leave.map { tr("Remind me at \(TimeFormat.clock($0))") } ?? tr("Remind me")).font(.system(size: 17, weight: .semibold)).frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent).tint(Theme.accent).disabled(chosen == nil || (leave ?? .distantPast) < Date())
            if set {
                Button("Remove reminder", role: .destructive) { if let chosen { reminders.cancel(chosen.departure) }; dismiss() }.font(.system(size: 15, weight: .medium))
            }
        }
    }

    private func estimate() async {
        let stop = chosen ?? options[0]
        if let here, let lat = stop.lat, let lon = stop.lon {
            let found = await Reminders.walk(from: here, to: CLLocationCoordinate2D(latitude: lat, longitude: lon), kmh: settings.walkKmh)
            walk = found
            // Two minutes to get out of the door, unless you said otherwise here before
            offered = reminders.habit(from: here, stopId: stop.departure.stopId) ?? found + 2
        }
        if !touched { minutes = chosen.flatMap { reminders.item($0.departure)?.minutes } ?? offered }
        // The first one you can still make
        if chosen == nil { chosen = options.first { $0.departure.time.addingTimeInterval(-Double(minutes) * 60) > Date() } ?? options.last }
    }

    private func save() async {
        guard let chosen else { return }
        guard await reminders.set(chosen.departure, stop: chosen.stop, minutes: minutes) else { refused = true; return }
        if let here, minutes != offered { reminders.remember(minutes, from: here, stopId: chosen.departure.stopId) }
        dismiss()
    }
}
