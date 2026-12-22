//
//  StopTimetable.swift
//  timetable
//
//  Classic hour / minute timetable for one platform or a set of lines (web/src/components/Timetable.tsx):
//  hours down the side, minutes as chips, past ones dimmed. Scheduled times only, from the offline schedule (the API
//  for stops it doesn't have). The day label picks one of the next 7 days; today starts at the current hour unless
//  "Earlier" is on. With several lines only the headsign modifier (A, B, a snowflake ...) is coloured.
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
    /// Today's hours before the current one are shown too
    @State private var showEarlier = false
    /// A later day picked from the day label (days since 1970-01-01); nil = today
    @State private var pickedDay: Int?
    @State private var daySheet = false
    @State private var loaded = false
    @State private var failed = false
    @State private var retry = 0
    /// Moves once a minute: departed times dim
    @State private var now = Foundation.Date()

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
            header
            if !loaded {
                SkeletonDepartureRows(count: 4)
            } else if failed && entries.isEmpty {
                ErrorView(message: tr("Could not load the timetable")) { retry += 1 }
            } else {
                let days = days
                if days.allSatisfy({ $0.hours.isEmpty }) {
                    Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                    Text("No departures").foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(24)
                }
                // Every day is its own section under its own label; the shown day's empty section says so (never a bare "Tomorrow" under "Today")
                if !days.allSatisfy({ $0.hours.isEmpty }), let first = days.first, first.hours.isEmpty {
                    Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                    Text(shownDay == today ? "No more departures today" : "No departures").font(.app(size: 15)).foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).frame(height: stopCardHeaderHeight)
                }
                ForEach(days.filter { !$0.hours.isEmpty }, id: \.day) { day in
                    // The shown day is named by the header; a following one by its own row
                    if day.day != shownDay {
                        Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                        HStack(spacing: 0) {
                            dayText(day.day).foregroundStyle(Theme.secondary).padding(.horizontal, 12)
                            Spacer(minLength: 0)
                        }
                        .frame(height: stopCardHeaderHeight)
                    }
                    ForEach(day.hours, id: \.hour) { hour in
                        Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                        HStack(alignment: .top, spacing: 0) {
                            Text(String(format: "%02d", hour.hour))
                                .font(.app(size: 17, weight: .bold)).monospacedDigit()
                                .frame(width: 40 * TextScale.factor).padding(.vertical, 6)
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
                // A picked day shows whole
                if shownDay == today, days.contains(where: { $0.hidden > 0 }) || showFullDay {
                    Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                    Button {
                        withAnimation(.smooth(duration: 0.3)) { showFullDay.toggle() }
                    } label: {
                        Text(showFullDay ? tr("Show less") : tr("Show full day"))
                            .font(.app(size: 14, weight: .semibold)).foregroundStyle(Theme.accent)
                            .frame(maxWidth: .infinity).frame(minHeight: 36 * TextScale.factor)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .animation(.smooth(duration: 0.3), value: loaded)
        .transition(.opacity)
        .task(id: "\(sources.map { $0.line.routeId + $0.stopId }.joined(separator: ","))|\(retry)|\(pickedDay ?? 0)") {
            var day: Int?
            while !Task.isCancelled {
                now = Foundation.Date()
                // A picked day that has arrived (or passed) is today
                if let picked = pickedDay, picked <= today { pickedDay = nil }
                // Scheduled times only change with the day (and a failed load is tried again)
                if day != today || failed {
                    await load()
                    day = today
                }
                try? await Task.sleep(for: .seconds(60 - now.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 60)))
            }
        }
    }

    private var today: Int { ServiceTime.localDay(now) }
    private var shownDay: Int { pickedDay ?? today }

    private func dayLabel(_ day: Int) -> String {
        if day == today { return tr("Today") }
        if day == today + 1 { return tr("Tomorrow") }
        let f = DateFormatter(); f.locale = L10n.locale; f.timeZone = TimeFormat.budapest; f.dateFormat = "EEE d MMM"
        return f.string(from: Foundation.Date(timeIntervalSince1970: ServiceTime.base(day) + 12 * 3600))
    }

    private func dayText(_ day: Int) -> some View {
        Text(dayLabel(day)).font(.app(size: 15, weight: .semibold)).lineLimit(1).fixedSize()
    }

    private func pick(_ new: Int) {
        guard new != shownDay else { return }
        loaded = false
        entries = []
        showEarlier = false
        pickedDay = new <= today ? nil : new
    }

    /// The days the menu lists, today first (the web's 7); any other day is in the calendar behind "Other day"
    private static let menuDays = 7

    /// Like the departures' time controls: the day on the left (a week from today, or any other in the calendar), "Earlier" on the right.
    private var header: some View {
        HStack(spacing: 6) {
            Menu {
                Picker("Day", selection: Binding(get: { shownDay }, set: { pick($0) })) {
                    ForEach(today..<(today + Self.menuDays), id: \.self) { Text(dayLabel($0)).tag($0) }
                    if shownDay >= today + Self.menuDays { Text(dayLabel(shownDay)).tag(shownDay) }
                }
                Divider()
                Button { daySheet = true } label: { Label("Other day", systemImage: "calendar") }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "clock")
                    Text(dayLabel(shownDay)).lineLimit(1)
                }
                .font(.app(size: 13, weight: .medium))
                .foregroundStyle(pickedDay == nil ? Color.primary : Theme.accent)
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            Spacer(minLength: 0)
            if shownDay == today {
                // A toggle here (earlier hours of today stay shown), so it looks like the departures' Arrivals
                Button { withAnimation(.smooth(duration: 0.3)) { showEarlier.toggle() } } label: {
                    Text("Earlier")
                        .font(.app(size: 13, weight: .medium))
                        .foregroundStyle(showEarlier ? Color.white : Color.primary)
                        .padding(.horizontal, 10).padding(.vertical, 2)
                        .background(showEarlier ? Theme.accent : Theme.fill, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(showEarlier ? .isSelected : [])
            }
        }
        .padding(.horizontal, 16)
        .frame(height: stopCardHeaderHeight)
        .sheet(isPresented: $daySheet) {
            TimePickerSheet(initial: Foundation.Date(timeIntervalSince1970: ServiceTime.base(shownDay) + 12 * 3600), showsTime: false) { choice in
                pick(choice.map { ServiceTime.localDay($0) } ?? today)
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
        // The departure takes its line's colour; past ones are faded
        // One line: all black. Several lines: each departure takes its line's colour
        let isPast = chip.time < now
        let base = chipColor(chip).opacity(isPast ? 0.5 : 1)
        var label = Text(minute).foregroundStyle(base)
        if let v = chip.variant {
            // The letter takes its line's colour: 22 and 22A share one, the letter says which variant leaves
            let c = chipColor(chip)
            let isSnow = "\u{2744}\u{2745}\u{2746}".contains(v)
            label = label + (isSnow ? Text(Image(systemName: "snowflake")).font(.app(size: 10)) : Text(v)).font(.app(size: 13, weight: .semibold)).foregroundStyle(isPast ? c.opacity(0.6) : c)
        }
        return label
            .fixedSize()
            // Past the variants of one colour they repeat: bold minutes tell those lines apart
            .font(.app(size: 17, weight: (chipVariant(chip)?.cycle ?? 0) > 0 ? .bold : .medium)).monospacedDigit()
            // Wheelchair accessible: a plain underline (explained in the legend)
            .underline(chip.accessible && settings.shows(.lowFloor))
            .padding(.horizontal, 2).padding(.vertical, 2)
            .frame(width: cellWidth, alignment: .leading)
            .accessibilityLabel("\(chip.line.shortName ?? "") \(TimeFormat.clock(chip.time)) \(chip.variant ?? "")")
    }

    // MARK: Grouping

    private struct Day { let day: Int; let hours: [Hour]; let hidden: Int }
    private struct Hour { let hour: Int; let chips: [TimetableChip] }

    private var days: [Day] {
        let cal = calendar
        let byDay = Dictionary(grouping: entries) { ServiceTime.localDay($0.time) }
        func hours(_ day: Int) -> [Hour] {
            let grouped = Dictionary(grouping: byDay[day] ?? []) { cal.component(.hour, from: $0.time) }
            return grouped.keys.sorted().map { h in Hour(hour: h, chips: (grouped[h] ?? []).sorted { $0.time < $1.time }) }
        }
        guard shownDay == today else { return [Day(day: shownDay, hours: hours(shownDay), hidden: 0)] }
        let currentHour = cal.component(.hour, from: now)
        let leftToday = (byDay[today] ?? []).filter { $0.time >= now }.count
        // Tomorrow too when little is left of today: few departures, or fewer than 4 hours of the day (times after midnight)
        let enough = leftToday >= Self.fewLeftToday && currentHour <= 20
        return (enough ? [today] : [today, today + 1]).map { day in
            let all = hours(day)
            let ahead = day == today ? all.filter { $0.hour >= currentHour } : all
            // Default: at least 4 hours, and more while they are sparse (up to 12 departures). "Show full day" lifts the limit.
            let window = showFullDay ? ahead.count : Self.hourWindow(ahead)
            let earlier = day == today && showEarlier ? all.filter { $0.hour < currentHour } : []
            return Day(day: day, hours: earlier + ahead.prefix(window), hidden: ahead.count - window)
        }
    }

    // MARK: Loading

    private func load() async {
        let sources = sources
        // The service day before too: its trips after midnight belong to this date
        let day = shownDay
        let results = await withTaskGroup(of: [TimetableChip]?.self) { group in
            for s in sources {
                group.addTask { await Self.chips(s, days: [day - 1, day, day + 1]) }
            }
            var all: [[TimetableChip]?] = []
            for await r in group { all.append(r) }
            return all
        }
        guard !Task.isCancelled else { return }
        // Partial results are kept; the error shows only when nothing loaded
        failed = !results.isEmpty && results.allSatisfy { $0 == nil }
        if !failed { entries = results.compactMap { $0 }.flatMap { $0 }.sorted { $0.time < $1.time } }
        loaded = true
    }

    /// One line's times: from the offline schedule, else the API (its delays taken off again).
    private nonisolated static func chips(_ s: TimetableSource, days: [Int]) async -> [TimetableChip]? {
        func chip(_ tripId: String, _ serviceDate: String?, _ time: Foundation.Date, _ headsign: String?, _ accessible: Bool) -> TimetableChip {
            TimetableChip(id: "\(s.line.routeId)|\(s.stopId)|\(tripId)|\(time.timeIntervalSince1970)", time: time, line: s.line, tripId: tripId,
                          serviceDate: serviceDate, stopId: s.stopId, headsign: headsign, accessible: accessible,
                          variant: timetableLineModifier(s.line.shortName))
        }
        if let local = await ScheduleStore.shared.timetable(stopId: s.stopId, routeId: s.line.routeId, days: days) {
            return local.map { chip($0.tripId, $0.serviceDate, $0.departure, $0.headsign, $0.accessible) }
        }
        guard let data = try? await Network.shared.fetch(TimetableQuery(stopId: s.stopId, routeId: s.line.routeId, range: .some(RangeInput(start: ServiceTime.isoDate(days[0]), end: ServiceTime.isoDate(days[days.count - 1]))))) else { return nil }
        return data.timetable.compactMap { e in
            guard let t = APIDate.parse(e.departure) else { return nil }
            return chip(e.tripId, e.serviceDate, t.addingTimeInterval(-Double(e.departureDelay ?? 0)), e.headsign,
                        e.wheelchairAccessible == .case(.available))
        }
    }
}

/// What the timetable's marks mean. A card of its own under the timetable, only needed when the accessibility marker is shown.
struct TimetableLegend: View {
    @Environment(AppSettings.self) private var settings

    var body: some View {
        if settings.shows(.lowFloor) {
            Card {
                HStack(spacing: 8) {
                    Text("00").font(.app(size: 15, weight: .semibold)).underline().monospacedDigit()
                    Text(tr("Accessibility")).font(.app(size: 14)).foregroundStyle(Theme.secondary)
                    Spacer(minLength: 0)
                }
                .padding(16)
            }
        }
    }
}

/// The "i" by the heading while the timetable shows: these are not live times.
struct TimetableNoteButton: View {
    @State private var shown = false

    var body: some View {
        Button { shown = true } label: {
            Image(systemName: "info.circle").font(.app(size: 16))
                .foregroundStyle(Theme.secondary)
                .frame(width: 32, height: 24)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("About these times")
        .popover(isPresented: $shown) {
            Text("Scheduled times only. Delays and cancellations are not shown here: the departures list has them.")
                .font(.app(size: 15))
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: 260, alignment: .leading)
                .padding(16)
                .presentationCompactAdaptation(.popover)
        }
    }
}
