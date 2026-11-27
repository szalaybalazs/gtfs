//
//  StopTimetable.swift
//  timetable
//
//  Classic hour / minute timetable for one platform or a set of lines (web/src/components/Timetable.tsx):
//  hours down the side, minutes as chips, past ones dimmed, the next one highlighted. With several
//  lines only the headsign modifier (A, B, a snowflake ...) is coloured; no legend.
//

import SwiftUI
import Flow
import TimetableAPI

/// One line at one stop: what a timetable is asked for.
struct TimetableSource: Hashable {
    let line: LineRef
    let stopId: String
}

private struct TimetableChip: Identifiable {
    let id: String
    let time: Foundation.Date
    let line: LineRef
    let tripId: String
    let serviceDate: String?
    let stopId: String
    let headsign: String?
    let isPast: Bool
    let realtime: Bool
    /// Seconds late (+) or early (-); nil when not tracked live
    let delay: Int?
    let accessible: Bool
    /// The modifier token the trip's headsign ends with, shown after the minute in its colour
    let variant: String?
}

/// The base number of a line: trailing letters dropped, so "22A" is "22".
func timetableLineBase(_ shortName: String?) -> String {
    var base = shortName ?? ""
    while let last = base.last, last.isLetter || "\u{2744}\u{2745}\u{2746}".contains(last) { base.removeLast() }
    return base
}

/// The modifier on the line badge itself: "22A" gives "A", "18" + snowflake gives the snowflake; nil without one.
func timetableLineModifier(_ shortName: String?) -> String? {
    let name = shortName ?? ""
    let base = timetableLineBase(name)
    let rest = String(name.dropFirst(base.count))
    return rest.isEmpty ? nil : rest
}

// Line colours in the timetable: LineVariants (shades of each line's own colour, same values as the web).

/// Height of the row above a stop card's list: the departures' time controls and the timetable's day label share it.
let stopCardHeaderHeight: CGFloat = 40

struct StopTimetable: View {
    let sources: [TimetableSource]

    @Environment(AppSettings.self) private var settings
    @State private var entries: [TimetableChip] = []
    @State private var showFullDay = false
    @State private var loaded = false
    @State private var failed = false
    @State private var retry = 0

    /// Colour only when the lines differ by base number (22 and 22A are one line: plain, the letter alone says the variant)
    private var multi: Bool { Set(sources.map { timetableLineBase($0.line.shortName) }).count > 1 }
    /// Each line a shade of its own colour (lines of one colour told apart by lightness); same values as the web.
    private var variants: [String: LineVariants.Variant] { LineVariants.forTimetable(sources.map(\.line)) }
    /// Fixed cells so minutes line up in columns from hour to hour: room for the minute, a variant letter and the live mark.
    private var cellWidth: CGFloat { sources.contains { timetableLineModifier($0.line.shortName) != nil } ? 42 : 34 }

    /// Show tomorrow as well when fewer than this many departures are left today.
    private static let fewLeftToday = 8

    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeFormat.budapest; return c }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !loaded {
                SkeletonDepartureRows(count: 4)
            } else if failed && entries.isEmpty {
                ErrorView(message: tr("Could not load the timetable")) { retry += 1 }
            } else if days.isEmpty {
                Text("No departures").foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(24)
            } else {
                ForEach(days, id: \.day) { day in
                    // Same row height as the departures' time controls; the day word sits centred over the hour column
                    HStack(spacing: 0) {
                        Text(day.label)
                            .font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.secondary)
                            .lineLimit(1).fixedSize()
                            .frame(minWidth: 40)
                            .padding(.horizontal, 4)
                        Spacer(minLength: 0)
                    }
                    .frame(height: stopCardHeaderHeight)
                    ForEach(day.hours, id: \.hour) { hour in
                        Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                        HStack(alignment: .top, spacing: 0) {
                            Text(String(format: "%02d", hour.hour))
                                .font(.system(size: 17, weight: .bold)).monospacedDigit()
                                .frame(width: 40).padding(.vertical, 6)
                                .frame(maxHeight: .infinity, alignment: .top)
                                .background(Theme.fill)
                            HFlow(itemSpacing: 1, rowSpacing: 1) {
                                ForEach(hour.chips) { chip in
                                    if let date = chip.serviceDate {
                                        TransitLink(value: TripTarget(tripId: chip.tripId, serviceDate: date, from: chip.stopId, route: chip.line, headsign: chip.headsign)) {
                                            chipView(chip)
                                        }
                                        .buttonStyle(.plain)
                                    } else { chipView(chip) }
                                }
                            }
                            .padding(.horizontal, 6).padding(.vertical, 4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if days.contains(where: { $0.hidden > 0 }) || showFullDay {
                    Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                    Button {
                        withAnimation(.smooth(duration: 0.3)) { showFullDay.toggle() }
                    } label: {
                        Text(showFullDay ? tr("Show less") : tr("Show full day"))
                            .font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.accent)
                            .frame(maxWidth: .infinity).frame(height: 36)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .animation(.smooth(duration: 0.3), value: loaded)
        .transition(.opacity)
        .task(id: "\(sources.map { $0.line.routeId + $0.stopId }.joined(separator: ","))|\(retry)") {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    /// How many hour rows to show by default: at least 4, and more while they hold fewer than 12 departures.
    private static func hourWindow(_ hours: [Hour]) -> Int {
        var shown = 0, chips = 0
        for h in hours {
            if shown >= 4 && chips >= 12 { break }
            shown += 1
            chips += h.chips.count
        }
        return shown
    }

    // MARK: Chips

    /// One line: plain black. Several lines: each takes the colour assigned to its line (the same one its badge gets above).
    private func chipVariant(_ chip: TimetableChip) -> LineVariants.Variant? {
        multi ? variants[timetableLineBase(chip.line.shortName)] : nil
    }

    private func chipColor(_ chip: TimetableChip) -> Color {
        chipVariant(chip)?.color ?? Color.primary
    }

    private func chipView(_ chip: TimetableChip) -> some View {
        let minute = String(format: "%02d", calendar.component(.minute, from: chip.time))
        // The departure takes its line's colour; past ones are faded, realtime is marked by the live icon
        // One line: all black. Several lines: each departure takes its line's colour
        let base = chipColor(chip).opacity(chip.isPast ? 0.5 : 1)
        var label = Text(minute).foregroundStyle(base)
        if let v = chip.variant {
            // The letter takes its line's colour: 22 and 22A share one, the letter says which variant leaves
            let c = chipColor(chip)
            let isSnow = "\u{2744}\u{2745}\u{2746}".contains(v)
            label = label + (isSnow ? Text(Image("snow")).font(.system(size: 11)) : Text(v)).font(.system(size: 13, weight: .semibold)).foregroundStyle(chip.isPast ? c.opacity(0.6) : c)
        }
        // Live mark after the minute, coloured by timeliness: green on time, red late, purple early
        let status = RealtimeStatus(realtime: chip.realtime, delay: chip.delay)
        // The live mark sits over the top-right corner, outside the layout, so it never squeezes the digits
        return label
            .fixedSize()
            .overlay(alignment: .topTrailing) {
                if chip.realtime {
                    LiveIcon(size: 8).foregroundStyle(Theme.color(status).opacity(chip.isPast ? 0.5 : 1)).offset(x: 3, y: -3)
                }
            }
            // Past the variants of one colour they repeat: bold minutes tell those lines apart
            .font(.system(size: 17, weight: (chipVariant(chip)?.cycle ?? 0) > 0 ? .bold : .regular)).monospacedDigit()
            // Wheelchair accessible: a plain underline (explained in the legend)
            .underline(chip.accessible && settings.shows(.lowFloor))
            .padding(.horizontal, 2).padding(.vertical, 2)
            .frame(width: cellWidth, alignment: .leading)
            .accessibilityLabel("\(chip.line.shortName ?? "") \(TimeFormat.clock(chip.time)) \(chip.variant ?? "")")
    }

    // MARK: Grouping

    private struct Day { let day: Foundation.Date; let label: String; let hours: [Hour]; let hidden: Int }
    private struct Hour { let hour: Int; let chips: [TimetableChip] }

    private var days: [Day] {
        let cal = calendar
        let now = Foundation.Date()
        let byDay = Dictionary(grouping: entries) { cal.startOfDay(for: $0.time) }
        let keys = byDay.keys.sorted()
        let today = cal.startOfDay(for: now)
        let leftToday = (byDay[today] ?? []).filter { !$0.isPast }.count
        let shown = leftToday >= Self.fewLeftToday ? keys.filter { $0 == today } : Array(keys.filter { $0 >= today }.prefix(byDay[today] == nil ? 1 : 2))
        return shown.map { key in
            let label: String
            if key == today { label = tr("Today") } else if cal.isDateInTomorrow(key) { label = tr("Tomorrow") } else {
                let f = DateFormatter(); f.locale = L10n.locale; f.timeZone = TimeFormat.budapest; f.dateFormat = "EEE d MMM"
                label = f.string(from: key)
            }
            let hours = Dictionary(grouping: byDay[key] ?? []) { cal.component(.hour, from: $0.time) }
            // Today starts at the current hour: earlier hours are gone, not just dimmed
            let fromHour = key == today ? cal.component(.hour, from: now) : 0
            let all = hours.keys.filter { $0 >= fromHour }.sorted().map { h in
                Hour(hour: h, chips: (hours[h] ?? []).sorted { $0.time < $1.time })
            }
            // Default: at least 4 hours, and more while they are sparse (up to 12 departures). "Show full day" lifts the limit.
            let window = showFullDay ? all.count : Self.hourWindow(all)
            return Day(day: key, label: label, hours: Array(all.prefix(window)), hidden: all.count - window)
        }
    }

    // MARK: Loading

    private func load() async {
        let sources = sources
        let results = await withTaskGroup(of: [TimetableChip]?.self) { group in
            for s in sources {
                group.addTask {
                    guard let data = try? await Network.shared.fetch(TimetableQuery(stopId: s.stopId, routeId: s.line.routeId, range: .null)) else { return nil }
                    return data.timetable.compactMap { e -> TimetableChip? in
                        guard let t = APIDate.parse(e.departure) else { return nil }
                        return TimetableChip(
                            id: "\(s.line.routeId)|\(s.stopId)|\(e.tripId)|\(e.departure)", time: t, line: s.line, tripId: e.tripId, serviceDate: e.serviceDate, stopId: s.stopId, headsign: e.headsign,
                            isPast: e.isPast,
                            realtime: e.departureDelay != nil || e.arrivalDelay != nil,
                            delay: e.departureDelay ?? e.arrivalDelay,
                            accessible: e.wheelchairAccessible == .case(.available),
                            variant: timetableLineModifier(s.line.shortName))
                    }
                }
            }
            var all: [[TimetableChip]?] = []
            for await r in group { all.append(r) }
            return all
        }
        guard !Task.isCancelled else { return }
        failed = !results.isEmpty && results.allSatisfy { $0 == nil } // partial results are kept; the error shows only when nothing loaded
        if !results.isEmpty && !results.allSatisfy({ $0 == nil }) { entries = results.compactMap { $0 }.flatMap { $0 }.sorted { $0.time < $1.time } }
        loaded = true
    }
}

/// What the timetable's marks mean. A card of its own under the timetable, only needed when the accessibility marker is shown.
struct TimetableLegend: View {
    @Environment(AppSettings.self) private var settings

    var body: some View {
        if settings.shows(.lowFloor) {
            Card {
                HStack(spacing: 8) {
                    Text("00").font(.system(size: 15, weight: .semibold)).underline().monospacedDigit()
                    Text(tr("Wheelchair accessible")).font(.system(size: 14)).foregroundStyle(Theme.secondary)
                    Spacer(minLength: 0)
                }
                .padding(16)
            }
        }
    }
}
