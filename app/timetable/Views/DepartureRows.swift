//
//  DepartureRows.swift
//  timetable
//
//  Timeline rows and the Lines board (web/src/components/Departures.tsx, LineBoard.tsx).
//

import SwiftUI
import Flow

/// "ARRIVES" tag on a trip that ends here.
private struct ArrivesTag: View {
    var body: some View {
        Text("ARRIVES")
            .font(.app(size: 12, weight: .semibold))
            .foregroundStyle(Theme.secondary)
            .padding(.horizontal, 6)
            .frame(height: 18)
            .background(Theme.fill, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

private func isLive(_ d: Departure) -> Bool {
    RealtimeStatus(realtime: d.realtime, delay: d.delay) != .scheduled
}

/// One departure in time order: badge, destination, marks and exact time, big countdown, chevron.
struct DepartureRow: View {
    @Environment(AppSettings.self) private var settings
    let departure: Departure
    let now: Date
    var fixed = false
    /// The trip you arrived on: marked "Your trip" and tinted.
    var mine = false
    /// Where it leaves from (the platform's name), shown small above the row.
    var platform: String? = nil
    /// From an hour: "2h" with "40 min" under it. Only in a stop's list of rare departures (see `Countdown.sparse`)
    var hours = false

    var body: some View {
        let d = departure
        let status = RealtimeStatus(realtime: d.realtime, delay: d.delay)
        let seconds = d.time.timeIntervalSince(now)
        // Just departed: -1, -2... in plain text, faded
        let justLeft = seconds < 0 && seconds >= -60
        let left = seconds < -60
        let days = seconds < 86400 ? 0 : ServiceTime.localDay(d.time) - ServiceTime.localDay(now)
        let count: CountdownText = fixed && seconds < 0
            ? CountdownText(value: String(Int((-seconds / 60).rounded(.up))), unit: tr("min before"))
            : left ? CountdownText(value: String(Int((-seconds / 60).rounded())), unit: tr("min ago"))
            : justLeft ? Countdown.justLeft(seconds)
            // From the day after tomorrow on, in days: "5 days", not "100h 8 min"
            : seconds >= 86400 && days >= 2 ? CountdownText(value: String(days), unit: tr("days"))
            : hours && seconds >= 3600 || seconds >= 86400 ? CountdownText(value: "\(Int(seconds / 3600))\(tr("h"))", unit: Int(seconds / 60) % 60 == 0 ? nil : "\(Int(seconds / 60) % 60) \(tr("min"))")
            : Countdown.upcoming(seconds)
        HStack(spacing: 12) {
            if let route = d.route { LineBadge(line: route) }
            VStack(alignment: .leading, spacing: 0) {
                if let platform {
                    Text(platform).font(.app(size: 12, weight: .semibold)).foregroundStyle(Theme.secondary).lineLimit(1).padding(.bottom, 1)
                }
                if mine {
                    Text("YOUR TRIP").font(.app(size: 12, weight: .semibold)).foregroundStyle(Theme.accent)
                }
                Text(d.headsign ?? "—")
                    .font(.app(size: 17, weight: .medium))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                HFlow(itemSpacing: 4, rowSpacing: 0) {
                    if d.terminates { ArrivesTag() }
                    if d.frontDoor { MarkerIcon(marker: .frontDoor) }
                    if d.onRequest { MarkerIcon(marker: .demand) }
                    if d.wheelchairAccessible { MarkerIcon(marker: .lowFloor, label: tr("Accessibility")) }
                    if d.bikesAllowed { MarkerIcon(marker: .bikes) }
                    // The time that no longer holds and the real one stay together
                    HStack(spacing: 2) {
                        if status == .late || status == .early, let delay = d.delay {
                            Text(TimeFormat.clock(d.time.addingTimeInterval(-Double(delay))))
                                .strikethrough().foregroundStyle(Theme.secondary).padding(.trailing, 2)
                        }
                        Text(TimeFormat.clock(d.time))
                        if status != .scheduled { LiveIcon(size: 14) }
                    }
                    .foregroundStyle(Theme.color(status))
                }
                .font(.app(size: 15).monospacedDigit())
                .padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // Countdown stays plain (black, grey once gone); colour lives on the time line. Live mark in its own corner.
            VStack(alignment: .trailing, spacing: 0) {
                // Numbers roll, the seconds included (off with the setting); a clock time may have to shrink
                if count.unit != nil {
                    RollingText(value: count.value, size: 24, weight: .bold, color: left ? Theme.secondary : .primary, animated: settings.animateNumbers)
                } else {
                    Text(count.value).font(.app(size: 24, weight: .bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                }
                Text(count.unit ?? " ").font(.app(size: 11, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(1).minimumScaleFactor(0.7)
            }
            .foregroundStyle(left ? Theme.secondary : Color.primary)
            // A fixed column: a minus sign or "min ago" must not widen it and squeeze (wrap) the destination
            .frame(width: 56 * TextScale.factor, alignment: .trailing)
            .padding(.trailing, 14)
            .overlay(alignment: .topTrailing) {
                if status != .scheduled {
                    LiveIcon(size: 12).foregroundStyle(Theme.secondary)
                }
            }
            Chevron()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .opacity(left || justLeft ? 0.45 : 1)
        .background(mine ? Theme.accent.opacity(0.1) : Color.clear)
    }
}

/// One countdown column of the Lines board. Fixed width, so every row lines up; nothing may overflow it:
/// minutes / half minutes / seconds (always minutes, however far: a line's next three compare at a glance), and the live mark on the unit line, never over the digits.
struct BoardCountdown: View {
    let departure: Departure
    let now: Date
    var small = false
    var fixed = false
    @Environment(AppSettings.self) private var settings

    var body: some View {
        let d = departure
        let seconds = d.time.timeIntervalSince(now)
        let left = seconds < 0
        let text: CountdownText = left && (fixed || seconds <= -3600) ? CountdownText(value: "-\(Int((-seconds / 60).rounded(.up)))", unit: tr("min"))
            : left ? CountdownText(value: "-\(Int((-seconds).rounded(.up)))", unit: tr("sec"))
            : Countdown.upcoming(seconds)
        let size: CGFloat = small ? 16 : 24
        VStack(alignment: .trailing, spacing: 0) {
            // Fixed height, so the unit lines stay level
            Group {
                // Numbers roll, the seconds included, as on the timeline; three digits may have to shrink to the column, which rolling ones can't
                if text.value.count <= 2 {
                    RollingText(value: text.value, size: size, weight: .bold, color: small ? Theme.secondary : .primary, animated: settings.animateNumbers)
                } else {
                    Text(text.value).font(.app(size: size, weight: .bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
                }
            }
                .frame(height: small ? 16 : 24, alignment: .bottomTrailing)
                .overlay(alignment: .topTrailing) {
                    // Live mark right after the number, hanging into the gap between columns so it never shifts the digits
                    if isLive(d) && !left {
                        LiveIcon(size: small ? 8 : 10).foregroundStyle(Theme.secondary)
                            .offset(x: small ? 8 : 10)
                    }
                }
            Text(text.unit ?? " ")
            .font(.app(size: small ? 10 : 11, weight: .medium))
            .foregroundStyle(Theme.secondary)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
        }
        .foregroundStyle(small ? Theme.secondary : Color.primary)
        .opacity(left ? 0.45 : 1)
        .frame(width: small ? 36 : 44, alignment: .trailing)
    }
}

/// One line + direction: the next departure big, the following ones smaller beside it.
struct LineBoardRow: View {
    let list: [Departure]
    let now: Date
    var fixed = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let d = list[0]
        let columns = sizeClass == .regular ? 4 : 3
        let shown = Array(list.prefix(columns))
        HStack(spacing: 10) {
            if let route = d.route { LineBadge(line: route) }
            VStack(alignment: .leading, spacing: 2) {
                Text(d.headsign ?? "—")
                    .font(.app(size: 17, weight: .medium))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                if d.terminates { ArrivesTag() }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 12) {
                ForEach(Array(shown.enumerated()), id: \.element.id) { i, dep in
                    BoardCountdown(departure: dep, now: now, small: i > 0, fixed: fixed)
                }
                // Empty columns when a line has fewer coming, so the big times stay lined up
                ForEach(0..<(columns - shown.count), id: \.self) { _ in
                    Color.clear.frame(width: 36, height: 1)
                }
            }
            .animation(.easeOut(duration: 0.4), value: shown.map(\.id))
            Chevron()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

/// What a station's list derives from its departures, kept between the clock's ticks (outside SwiftUI state, like
/// `DepartureTracker`): the page redraws every second, and grouping and sorting a busy stop's rows each time was most
/// of that work (T-4). Worked out again only when the rows themselves change: a refresh, or one coming or going.
final class StationRows {
    private var source: [Departure] = [], withArrivals = false, distinct: [Departure] = []
    private var grouped: [Departure] = [], board: [(key: String, list: [Departure])] = []

    /// Arrivals only when wanted; a trip calling at two platforms of the group shows once (its first stop here).
    func distinct(_ all: [Departure], arrivals: Bool) -> [Departure] {
        if all != source || arrivals != withArrivals {
            source = all; withArrivals = arrivals
            distinct = all.filter { arrivals || !$0.terminates }.oncePerTrip()
        }
        return distinct
    }

    /// `LineBoardGrouping.rows` of the rows on screen.
    func board(_ visible: [Departure]) -> [(key: String, list: [Departure])] {
        if visible != grouped {
            grouped = visible
            board = LineBoardGrouping.rows(visible)
        }
        return board
    }
}

enum LineBoardGrouping {
    /// One row per line + direction; arrivals get their own row. Metro first, then tram, ...; by line number, then destination.
    static func rows(_ departures: [Departure]) -> [(key: String, list: [Departure])] {
        var order: [String] = []
        var groups: [String: [Departure]] = [:]
        for d in departures.oncePerTrip() {
            let key = "\(d.route?.routeId ?? "")|\(d.headsign ?? "")|\(d.terminates ? "arr" : "dep")"
            if groups[key] == nil { order.append(key) }
            groups[key, default: []].append(d)
        }
        return order.map { (key: $0, list: groups[$0]!) }.sorted { a, b in
            let x = a.list[0], y = b.list[0]
            if let lx = x.route, let ly = y.route {
                if lineOrder(lx, ly) { return true }
                if lineOrder(ly, lx) { return false }
            }
            return compareText(x.headsign, y.headsign) == .orderedAscending
        }
    }
}
