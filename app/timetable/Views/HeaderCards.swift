//
//  HeaderCards.swift
//  timetable
//
//  The header cards of a trip and of a stop: the top of their pages and the map's bottom sheet
//  (web/src/components/VehicleInfoCard.tsx, StopInfoCard.tsx).
//

import SwiftUI

/// Delay (s) at the last stop with realtime data at or before the vehicle's next stop (web/src/lib/delay.ts).
func latestDelay(_ stops: [TripStop], now: Date) -> Int? {
    let next = stops.firstIndex { $0.departure > now } ?? stops.count - 1
    guard next >= 0 else { return nil }
    for s in stops[...next].reversed() where s.realtime { return s.departureDelay ?? s.arrivalDelay }
    return nil
}

/// The via at the stop the vehicle last left: live stop times when loaded, else the schedule's (web: useScheduleVia)
func currentVia(_ info: ScheduleVia, serviceDate: String, live: [TripStop]?, now: Date) -> String? {
    let times: [Date]
    if let live, !live.isEmpty {
        times = live.map(\.departure)
    } else {
        guard let day = ServiceTime.dayNumber(serviceDate) else { return nil }
        let base = ServiceTime.base(day)
        times = info.departures.map { Date(timeIntervalSince1970: base + Double($0)) }
    }
    guard let next = times.firstIndex(where: { $0 > now }) else { return nil }
    let at = max(0, next - 1)
    var k = at
    // Live stop lists can differ from the timetable's (skipped or added stops): match by stop id
    if let live, at < live.count, info.stopIds.indices.contains(at) ? info.stopIds[at] != live[at].stopId : true {
        guard let i = info.stopIds.firstIndex(of: live[at].stopId) else { return nil }
        k = i
    }
    return info.vias.indices.contains(k) ? info.vias[k] : nil
}

extension EnvironmentValues {
    /// In the map's sheet: the header keeps clear of the close button on its row
    var headerCloseRoom: Bool { get { self[HeaderCloseRoomKey.self] } set { self[HeaderCloseRoomKey.self] = newValue } }
}
private struct HeaderCloseRoomKey: EnvironmentKey { static let defaultValue = false }

private struct HeaderSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// Line, destination, via, which vehicle, then how it is now: delay, accessibility and the age of its position.
struct VehicleHeader<Status: View>: View {
    let route: LineRef?
    let headsign: String?
    let model: String?
    let plate: String?
    var wheelchair = false
    /// Outer nil while not known yet (its line is kept free), inner nil: there is none
    let via: String??
    let updated: Date?
    /// A trip's status row (an unassigned vehicle has none)
    var hasStatus = true
    @ViewBuilder var status: Status
    @Environment(\.headerCloseRoom) private var closeRoom
    @Environment(AppSettings.self) private var settings

    var body: some View {
        let name = vehicleName(model)
        let marked = wheelchair && settings.shows(.lowFloor)
        let type = headsign != nil ? name : nil
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                if let route { LineBadge(line: route) }
                Text(headsign ?? name ?? tr("Unknown destination"))
                    .font(.system(size: 20, weight: .bold)).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                    // The close button's room, on this row only
                    .padding(.trailing, closeRoom ? 30 : 0)
            }
            // Only rows with something in them
            if let v = via ?? nil {
                Text(v).font(.system(size: 15)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            if type != nil || plate != nil {
                // A long type gives way, the plate never does
                HStack(spacing: 0) {
                    if let type { Text(type) }
                    if let plate { Text(type == nil ? plate : " · \(plate)").layoutPriority(1) }
                }
                .font(.system(size: 15)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            if hasStatus || updated != nil || marked {
                HStack(spacing: 8) {
                    status.font(.system(size: 15))
                    if marked { MarkerIcon(marker: .lowFloor, label: tr("Accessible")) }
                    Spacer(minLength: 0)
                    if let updated { RefreshedAge(updated: updated) }
                }
                .frame(minHeight: 20)
                .padding(.top, 2)
            }
        }
        .modifier(HeaderSurface())
    }
}

/// "On time" / "3 min late" / "2 min early"; "Scheduled" without realtime.
struct DelayStatus: View {
    let delay: Int?
    var body: some View {
        if let delay {
            let minutes = Int((Double(abs(delay)) / 60).rounded())
            if RealtimeStatus(realtime: true, delay: delay) == .onTime {
                Text("On time").fontWeight(.semibold).foregroundStyle(Theme.live)
            } else {
                Text(delay > 0 ? tr("\(minutes) min late") : tr("\(minutes) min early"))
                    .fontWeight(.semibold).monospacedDigit().foregroundStyle(delay > 0 ? Theme.late : Theme.early)
            }
        } else {
            Text("Scheduled").font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.secondary)
                .padding(.horizontal, 10).padding(.vertical, 2).background(Theme.fill, in: Capsule())
        }
    }
}

/// A stop or stop group: name, direction (or a note), lines; optionally a trip's time there.
struct StopHeader: View {
    @Environment(\.headerCloseRoom) private var closeRoom
    let name: String?
    /// A platform's directions; nil for a group
    var headsigns: [String]? = nil
    var note: String? = nil
    let routes: [LineRef]
    /// A whole group: kinds of transport as pictograms instead of every badge
    var compact = false
    var recolor = false
    /// When the real times under it were sent
    var updated: Date? = nil
    var time: (at: Date, status: RealtimeStatus)? = nil
    private static let corner: CGFloat = 72

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text(name ?? "Placeholder name").font(.system(size: 22, weight: .bold))
                    .padding(.trailing, closeRoom ? 30 : 0)
                    .redacted(reason: name == nil ? .placeholder : [])
                if let headsigns, !headsigns.isEmpty {
                    Text(tr("towards \(headsigns.joined(separator: " / "))")).font(.system(size: 15)).foregroundStyle(Theme.secondary).lineLimit(2)
                }
                if let note { Text(note).font(.system(size: 15)).foregroundStyle(Theme.secondary) }
            }
            if !routes.isEmpty {
                Group {
                    if compact {
                        HStack(spacing: 6) {
                            ForEach(LineCategory.allCases.filter { c in routes.contains { LineCategory.of($0) == c } }, id: \.self) { ModeIcon(category: $0, size: 24) }
                            Text(tr("\(routes.count) lines")).font(.system(size: 15)).foregroundStyle(Theme.secondary).padding(.leading, 2)
                        }
                        .padding(.trailing, Self.corner)
                    } else {
                        LineBadges(lines: routes, recolor: recolor, expands: true, corner: Self.corner)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                // In the corner, as on a trip's card. Its room is always kept, so the badges stay put when it comes
                .overlay(alignment: .bottomTrailing) { if let updated { RefreshedAge(updated: updated).frame(height: 24) } }
            }
            if let time {
                HStack(spacing: 4) {
                    Text(TimeFormat.clock(time.at))
                    if time.status != .scheduled { LiveIcon(size: 14) }
                }
                .font(.system(size: 15, weight: .semibold)).monospacedDigit().foregroundStyle(Theme.color(time.status))
            }
        }
        .modifier(HeaderSurface())
    }
}

/// Where the trip is: before, during or after its run (shared by its header and its stop list).
struct TripPhase: Equatable {
    let started: Bool
    let finished: Bool
    let fix: (next: Int, progress: Double)?
    let timedNext: Int
    var nextIndex: Int { fix?.next ?? timedNext }

    /// `steady` (the page's model) keeps the marker from stepping back on a noisy fix
    @MainActor init(_ stops: [TripStop], vehicle: TripVehicle?, now: Date, steady: TripViewModel? = nil) {
        timedNext = stops.firstIndex { $0.departure > now } ?? -1
        finished = timedNext == -1 && !stops.isEmpty
        // A live fix already past the first leg means it has left, even if the timetable says it hasn't yet
        let early = timedNext == 0 && !finished ? TripView.snap(vehicle, stops, near: 1).flatMap { $0.next > 1 || $0.progress > 0.05 ? $0 : nil } : nil
        started = (timedNext != 0 || early != nil) && !stops.isEmpty
        let raw = started && !finished ? (early ?? TripView.snap(vehicle, stops, near: timedNext)) : nil
        fix = raw.map { steady?.steady($0) ?? $0 }
    }

    static func == (a: TripPhase, b: TripPhase) -> Bool {
        a.started == b.started && a.finished == b.finished && a.timedNext == b.timedNext && a.fix?.next == b.fix?.next && a.fix?.progress == b.fix?.progress
    }
}

/// The trip's header card from its model; before the trip has loaded, from what the map knows.
struct TripHeader: View {
    let model: TripViewModel
    var route: LineRef?
    var headsign: String?
    var tripId: String?
    var serviceDate: String?
    /// The map's vehicle, until the trip's own arrives
    var mapVehicle: Vehicle? = nil
    /// Outer nil until looked up
    @State private var info: ScheduleVia??

    var body: some View {
        TimelineView(.seconds) { ctx in
            let trip = model.trip
            let stops = trip?.stops ?? []
            let phase = TripPhase(stops, vehicle: model.vehicle, now: ctx.date, steady: model)
            let v = model.vehicle
            let running = trip == nil || (phase.started && !phase.finished)
            VehicleHeader(
                route: trip?.route ?? route ?? mapVehicle?.route,
                headsign: trip?.headsign ?? stops.last?.name ?? headsign ?? mapVehicle?.headsign,
                model: v?.model ?? mapVehicle?.model, plate: v?.plate ?? mapVehicle?.plate, wheelchair: v?.wheelchair ?? false,
                via: via(trip, now: ctx.date),
                updated: running ? (v?.updated ?? mapVehicle?.updated) : nil,
                hasStatus: tripId != nil
            ) {
                if let trip { status(trip, phase, now: ctx.date) }
                else if !model.loaded, mapVehicle?.tripId != nil || mapVehicle == nil { Text("On time").redacted(reason: .placeholder) }
            }
        }
        .task(id: tripId) {
            info = nil
            guard let tripId else { return }
            info = .some(await ScheduleStore.shared.tripVia(tripId, routeId: route?.routeId ?? mapVehicle?.route?.routeId))
        }
    }

    private func via(_ trip: Trip?, now: Date) -> String?? {
        guard tripId != nil, let serviceDate else { return .some(nil) }
        guard let found = info else { return nil }
        guard let found else { return .some(nil) }
        return .some(currentVia(found, serviceDate: serviceDate, live: trip?.stops, now: now))
    }

    @ViewBuilder private func status(_ trip: Trip, _ phase: TripPhase, now: Date) -> some View {
        if phase.finished {
            Text("Past trip").foregroundStyle(Theme.secondary)
        } else if let first = trip.stops.first, !phase.started {
            let secs = first.departure.timeIntervalSince(now)
            (Text("Scheduled").fontWeight(.medium) + Text(" · ")
                + Text(secs < 3600 ? tr("departing in \(max(1, Int((secs / 60).rounded(.up)))) min") : tr("departing at \(TimeFormat.clock(first.departure))")))
                .foregroundStyle(Theme.secondary).lineLimit(1)
        } else {
            DelayStatus(delay: latestDelay(trip.stops, now: now))
        }
    }
}
