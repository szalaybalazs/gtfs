//
//  DayBreaks.swift
//  timetable
//
//  "Tomorrow" banners in departure lists: the next departure can be the next morning's (the last train has gone, a bus that
//  runs twice a day), and a bare "05:12" doesn't say so. Mirrors shared/src/dayBreaks.ts.
//  And "Last departure: 23:50" while the day's last one is near (shared/src/useLastDeparture.ts).
//

import SwiftUI

/// What the banner before a departure at `at` says, when the one before it (or now, for the first) was at `before`; nil: none.
/// A line running through the night (night buses, gaps under 90 minutes) has no break.
func dayBreak(before: Date, at: Date, now: Date) -> String? {
    // Trips after midnight still belong to the evening before
    func serviceDay(_ d: Date) -> Int { ServiceTime.localDay(d.addingTimeInterval(-3 * 3600)) }
    guard at.timeIntervalSince(before) >= 90 * 60, serviceDay(at) > serviceDay(before) else { return nil }
    switch ServiceTime.localDay(at) - ServiceTime.localDay(now) {
    case ...0: return tr("Today") // asked after midnight
    case 1: return tr("Tomorrow")
    default:
        let f = DateFormatter(); f.locale = L10n.locale; f.timeZone = TimeFormat.budapest; f.setLocalizedDateFormatFromTemplate("EEEE MMMM d")
        return f.string(from: at)
    }
}

/// The banners of a list in time order, by departure id (`from`: now, or the chosen time).
func dayBreaks(_ list: [Departure], from: Date, now: Date) -> [String: String] {
    var out: [String: String] = [:], before = from
    for d in list { out[d.id] = dayBreak(before: before, at: d.time, now: now); before = d.time }
    return out
}

/// A band as wide as the rows and in their type size, tinted like the row of your own trip: the day changing must not be
/// missed, and must look like part of the list.
struct DayBanner: View {
    let title: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "calendar").font(.system(size: 16, weight: .semibold))
            Text(title).font(.system(size: 17, weight: .semibold))
        }
        .foregroundStyle(Theme.accent)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 11)
        .background(Theme.accent.opacity(0.1))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// The day's last departure of these lines (any when nil), looked up every half minute; nil while it is more than two hours away.
struct LastDepartureReader<Content: View>: View {
    let stopIds: [String]
    let routeIds: [String]?
    @ViewBuilder let content: (String) -> Content
    @State private var last: Date?

    var body: some View {
        Group {
            // Always something, or the task wouldn't run
            if let last { content(tr("Last departure: \(TimeFormat.clock(last))")) } else { Color.clear.frame(height: 0) }
        }
        .task(id: stopIds + ["|"] + (routeIds ?? [])) {
            while !Task.isCancelled {
                let found = await ScheduleStore.shared.lastDeparture(stopIds: stopIds, routeIds: routeIds)
                if found != last { last = found }
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }
}

/// The bottom line of a departures list.
struct LastDepartureRow: View {
    let stopIds: [String]
    let routeIds: [String]?

    var body: some View {
        LastDepartureReader(stopIds: stopIds, routeIds: routeIds) { text in
            VStack(spacing: 0) {
                Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                Text(text)
                    .font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(Theme.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16).padding(.vertical, 10)
            }
        }
    }
}
