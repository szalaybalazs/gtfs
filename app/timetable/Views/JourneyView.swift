//
//  JourneyView.swift
//  timetable
//
//  One journey: its map and every leg in order (web/src/pages/JourneyPage.tsx).
//

import SwiftUI
import MapKit

struct JourneyView: View {
    let journey: Journey

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                JourneyMap(journey: journey)
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                VStack(spacing: 12) {
                    if let hint = HurryHint(journey) { hint }
                    Card {
                        VStack(spacing: 0) {
                            ForEach(Array(journey.legs.enumerated()), id: \.offset) { i, leg in
                                switch leg {
                                case .walk(let w): WalkRow(walk: w, first: i == 0, last: i == journey.legs.count - 1, arrival: journey.arrival)
                                case .ride(let r): RideRows(ride: r)
                                }
                            }
                        }
                        .padding(.vertical, 12)
                    }
                }
            }
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle("\(TimeFormat.clock(journey.departure)) – \(TimeFormat.clock(journey.arrival))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Text(journeyMinutes(journey.arrival.timeIntervalSince(journey.departure))).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.secondary)
            }
        }
    }
}

/// Rides along their line's own path in its colour, walks dotted.
private struct JourneyMap: View {
    let journey: Journey
    /// Each ride's path by its place in the legs; from stop to stop until it is worked out
    @State private var paths: [Int: [CLLocationCoordinate2D]] = [:]

    private func at(_ p: JourneyPoint) -> CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon) }

    var body: some View {
        Map(initialPosition: .automatic) {
            ForEach(Array(journey.legs.enumerated()), id: \.offset) { i, leg in
                switch leg {
                case .walk(let w):
                    MapPolyline(coordinates: [at(w.from), at(w.to)])
                        .stroke(Color.secondary, style: StrokeStyle(lineWidth: 4, lineCap: .round, dash: [0.1, 8]))
                case .ride(let r):
                    MapPolyline(coordinates: paths[i] ?? ([r.from] + r.via + [r.to]).map(at))
                        .stroke(Color(hex: r.line.color ?? "#6b7280"), style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round))
                    ForEach([r.from, r.to], id: \.self) { p in
                        Annotation("", coordinate: at(p)) {
                            Circle().fill(.white).overlay(Circle().strokeBorder(Color(hex: r.line.color ?? "#6b7280"), lineWidth: 3)).frame(width: 12, height: 12)
                        }
                    }
                }
            }
            if case .walk(let w)? = journey.legs.last { MapKit.Marker(w.to.name ?? "", coordinate: at(w.to)).tint(Theme.accent) }
            UserAnnotation()
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .task(id: journey.id) { paths = await ScheduleStore.shared.paths(journey) }
    }
}

private enum JourneyColumns {
    static let time: CGFloat = 52, line: CGFloat = 28
}

/// A time, the line or dots beside it, then the row's own content.
private struct JourneyRow<Mark: View, Content: View>: View {
    var time: Date?
    var status = RealtimeStatus.scheduled
    @ViewBuilder var mark: Mark
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 0) {
            Text(time.map(TimeFormat.clock) ?? "").font(.system(size: 15, weight: .semibold)).monospacedDigit().foregroundStyle(Theme.color(status))
                .frame(width: JourneyColumns.time, alignment: .trailing)
            mark.frame(width: JourneyColumns.line).frame(maxHeight: .infinity)
            content.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.trailing, 16)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct WalkRow: View {
    let walk: Journey.Walk
    let first: Bool
    let last: Bool
    let arrival: Date

    var body: some View {
        if first { end(walk.start, walk.from.name ?? tr("My location")) }
        // A change on the same platform still says how much time there is
        if walk.seconds >= 30 || walk.role == .transfer {
            JourneyRow {
                VStack(spacing: 5) { ForEach(0..<5, id: \.self) { _ in Circle().fill(Theme.secondary.opacity(0.5)).frame(width: 4, height: 4) } }.padding(.vertical, 6)
            } content: {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Image(systemName: walk.seconds < 30 ? "arrow.triangle.2.circlepath" : "figure.walk").frame(width: 18)
                        Text(walk.seconds < 30 ? tr("Change here") : tr("\(minutes(walk.seconds)) min walk") + " · \(walk.metres) m")
                    }
                    .font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.secondary)
                    if let c = walk.connection, walk.role == .transfer || c.needS > 0 { spare(c) }
                }
                .padding(.vertical, 8)
            }
        }
        if last { end(arrival, walk.to.name ?? tr("Destination")) }
    }

    private func minutes(_ s: Int) -> Int { max(1, Int((Double(s) / 60).rounded())) }

    @ViewBuilder private func spare(_ c: Journey.Connection) -> some View {
        let miss = c.ifMissed.map { tr("if missed: arrive \(TimeFormat.clock($0))") }
        if c.needS > 0 || c.fragile {
            Label {
                Text([c.needS > 0 ? tr("Hurry") : tr("Tight change"), c.needS > 0 ? nil : tr("\(max(0, c.marginS) / 60) min to spare"), miss].compactMap { $0 }.joined(separator: " · "))
            } icon: { Image(systemName: c.needS > 0 ? "figure.run" : "exclamationmark.triangle.fill") }
                .font(.system(size: 13, weight: .medium)).foregroundStyle(c.needS > 0 ? Theme.accent : Color.orange)
                .fixedSize(horizontal: false, vertical: true)
        } else {
            Text(tr("\(c.marginS / 60) min to spare")).font(.system(size: 13)).foregroundStyle(Theme.secondary)
        }
    }

    private func end(_ time: Date, _ name: String) -> some View {
        JourneyRow(time: time) {
            Circle().fill(Theme.accent).frame(width: 12, height: 12)
        } content: { Text(name).font(.system(size: 17, weight: .semibold)).padding(.vertical, 8) }
    }
}

private struct RideRows: View {
    let ride: Journey.Ride
    @State private var open = false

    private var color: Color { Color(hex: ride.line.color ?? "#6b7280") }
    private var status: RealtimeStatus { ride.delay == 0 ? .scheduled : RealtimeStatus(realtime: true, delay: ride.delay) }

    var body: some View {
        stop(ride.from, ride.departure, top: true)
        JourneyRow { color.frame(width: 6) } content: {
            NavigationLink(value: TripTarget(tripId: ride.tripId, serviceDate: ride.serviceDate, from: ride.from.stopId, route: ride.line, headsign: ride.headsign)) {
                HStack(spacing: 8) {
                    LineBadge(line: ride.line, fit: true)
                    Text(ride.headsign ?? "").font(.system(size: 15, weight: .medium)).lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 4)
                    Chevron()
                }
                .padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        JourneyRow { color.frame(width: 6) } content: {
            Button { withAnimation(.easeInOut(duration: 0.2)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(tr("\(ride.via.count + 1) stops") + " · " + journeyMinutes(ride.arrival.timeIntervalSince(ride.departure)))
                    if !ride.via.isEmpty { Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold)).rotationEffect(.degrees(open ? 180 : 0)) }
                }
                .font(.system(size: 13)).foregroundStyle(Theme.secondary).padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(ride.via.isEmpty)
        }
        if open {
            ForEach(Array(ride.via.enumerated()), id: \.offset) { _, p in
                JourneyRow {
                    ZStack { color.frame(width: 6); Circle().fill(Theme.surface).frame(width: 4, height: 4) }
                } content: { Text(p.name ?? "").font(.system(size: 15)).padding(.vertical, 5) }
            }
        }
        stop(ride.to, ride.arrival, top: false)
    }

    private func stop(_ p: JourneyPoint, _ time: Date, top: Bool) -> some View {
        JourneyRow(time: time, status: status) {
            ZStack {
                VStack(spacing: 0) { (top ? Color.clear : color); (top ? color : Color.clear) }.frame(width: 6)
                Circle().fill(Theme.surface).overlay(Circle().strokeBorder(color, lineWidth: 3)).frame(width: 14, height: 14)
            }
        } content: {
            NavigationLink(value: StationTarget(stationId: p.stopId ?? "", from: p.stopId)) {
                Text(p.name ?? "").font(.system(size: 17, weight: .semibold)).multilineTextAlignment(.leading).padding(.vertical, 8).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}
