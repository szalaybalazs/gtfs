//
//  PlannerView.swift
//  timetable
//
//  Plan tab: from A to B with the timetable on the device (web/src/pages/PlanPage.tsx; engine: Models/Planner).
//

import SwiftUI
import MapKit
import Flow

struct PlannerView: View {
    @Environment(AppSettings.self) private var settings
    @State private var model = PlannerViewModel.shared
    @State private var picking: End?
    @State private var choosingTime = false
    /// The saved place whose address is being picked
    @State private var saving: SavingPlace?
    @State private var naming: NamingPlace?

    private enum End: Int, Identifiable { case from, to; var id: Int { rawValue } }

    var body: some View {
        TabPage(title: "Plan", tab: 4, refresh: { await FreshRequest.$on.withValue(true) { await model.refresh(walkKmh: settings.walkKmh) } }) {
            VStack(spacing: Theme.gap) {
                ends
                timeRow
                // In the room a planned trip takes later; the place list has them too
                if model.to == nil { SavedPlaces(model: model, saving: $saving, naming: $naming) }
                results
            }
        }
        .savesPlaces(model, saving: $saving, naming: $naming)
        .transitDestinations()
        .navigationDestination(for: Journey.self) { JourneyView(journey: $0) }
        .sheet(item: $picking) { end in
            PlacePicker(title: end == .from ? "From" : "To", recent: model.recent, saved: model.saved, start: end == .from) { picked in
                if case .place(let p) = picked, !model.saved.contains(where: { $0.end == p }) { model.remember(p) }
                if let v = picked.vehicle { model.start(on: v); model.asksTo = false } else if end == .from { model.from = picked } else { model.to = picked }
                picking = nil
                // The other end is still open: straight on to it
                if end == .from, model.to == nil { Task { try? await Task.sleep(for: .milliseconds(450)); picking = .to } }
            }
            // (the next one starts afresh: the sheet may still be closing, and would keep the page it was on)
            .id(end)
        }
        .sheet(isPresented: $choosingTime) { PlanTimeSheet(time: model.time) { model.time = $0 } }
        // From a trip's page: where to? (once the tab is there: a sheet over a tab still coming in is dropped)
        .task(id: model.asksTo) {
            guard model.asksTo else { return }
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            model.asksTo = false
            picking = .to
        }
        .task(id: model.key(settings.walkKmh)) { await model.run(walkKmh: settings.walkKmh) }
    }

    private var ends: some View {
        Card {
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    endRow("From", model.from, symbol: "circle", end: .from)
                    Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale).padding(.leading, 48)
                    endRow("To", model.to, symbol: "mappin", end: .to)
                }
                Button { withAnimation(.easeInOut(duration: 0.2)) { model.swap() } } label: {
                    Image(systemName: "arrow.up.arrow.down").font(.app(size: 17, weight: .medium)).foregroundStyle(Theme.accent)
                        .frame(width: 52, height: 96).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(model.from?.vehicle != nil).opacity(model.from?.vehicle != nil ? 0.3 : 1)
                .accessibilityLabel("Swap")
            }
        }
    }

    private func endRow(_ title: LocalizedStringKey, _ value: PlanEnd?, symbol: String, end: End) -> some View {
        HStack(spacing: 0) {
        Button { picking = end } label: {
            HStack(spacing: 12) {
                PlaceIcon(symbol: value == .here ? "location.fill" : value?.vehicle != nil ? "tram.fill" : symbol, size: 20).font(.app(size: 15, weight: .medium))
                    .foregroundStyle(Theme.accent).frame(width: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(value?.vehicle != nil ? "The vehicle I’m on" : title).font(.app(size: 12)).foregroundStyle(Theme.secondary)
                    Text(value?.name ?? tr("Choose a place")).font(.app(size: 17, weight: value == nil ? .regular : .medium))
                        .foregroundStyle(value == nil ? Theme.secondary : .primary).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.leading, 16)
            .frame(height: 56)
        }
        .buttonStyle(RowButtonStyle())
        // Emptied, the saved places are back under the form
        if end == .to, value != nil {
            Button { model.to = nil } label: {
                Image(systemName: "xmark").font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.secondary)
                    .frame(width: 40, height: 56).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear")
        }
        }
    }

    private var timeRow: some View {
        HStack(spacing: 8) {
            // (on a vehicle it is always now)
            if model.from?.vehicle == nil { chip(timeLabel, symbol: "clock") { choosingTime = true } }
            Menu {
                Picker("Walking speed", selection: Binding(get: { settings.walkKmh }, set: { settings.walkKmh = $0 })) {
                    ForEach(AppSettings.walkSpeeds, id: \.self) { Text("\(Self.speed($0)) · \(Int($0)) km/h").tag($0) }
                }
            } label: { chipLabel(Self.speed(settings.walkKmh), symbol: "figure.walk") }
                .buttonStyle(.plain)
                .accessibilityLabel("Walking speed")
            Spacer(minLength: 0)
        }
    }

    private func chip(_ text: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { chipLabel(text, symbol: symbol) }.buttonStyle(.plain)
    }
    private func chipLabel(_ text: String, symbol: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: symbol).font(.app(size: 13, weight: .semibold))
            Text(text).font(.app(size: 15, weight: .medium))
            Image(systemName: "chevron.down").font(.app(size: 10, weight: .bold)).foregroundStyle(Theme.secondary)
        }
        .foregroundStyle(.primary)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Theme.surface, in: Capsule())
    }

    static func speed(_ kmh: Double) -> String { kmh <= 4 ? tr("Slow") : kmh <= 5 ? tr("Normal") : kmh <= 6 ? tr("Fast") : tr("Very fast") }

    private var timeLabel: String {
        func when(_ d: Date) -> String {
            ServiceTime.localDay(d) == ServiceTime.localDay(Date()) ? TimeFormat.clock(d)
                : d.formatted(Date.FormatStyle(locale: L10n.locale, timeZone: TimeFormat.budapest).weekday(.abbreviated)) + " " + TimeFormat.clock(d)
        }
        switch model.time {
        case .now: return tr("Leave now")
        case .leave(let t): return tr("Leave at \(when(t))")
        case .arrive(let t): return tr("Arrive by \(when(t))")
        }
    }

    @ViewBuilder private var results: some View {
        switch model.state {
        case .idle:
            note(tr("Choose where you’re going."))
        case .loading:
            Card { SkeletonDepartureRows(count: 5) }
        case .noLocation:
            note(tr("Your location isn’t available. Choose a starting place."))
        case .noSchedule:
            note(tr("The timetable isn’t on this device yet. Planning works once it has downloaded."))
        case .ready:
            if model.journeys.isEmpty { note(model.from?.vehicle != nil ? tr("No journey found from this vehicle.") : tr("No journey found. Try another time or other stops.")) }
            else {
                TimelineView(.periodic(from: .now, by: 10)) { context in
                    VStack(spacing: Theme.gap) {
                        ForEach(model.journeys) { j in
                            NavigationLink(value: j) { JourneyCard(journey: j, now: context.date, countdown: model.time == .now) }.buttonStyle(.plain)
                        }
                    }
                    .animation(.easeInOut(duration: 0.3), value: model.journeys.map(\.id))
                }
                if case .arrive = model.time { EmptyView() } else if !model.ended, model.from?.vehicle == nil {
                    Button { Task { await model.more(walkKmh: settings.walkKmh) } } label: {
                        Text("Later").font(.app(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(.plain).disabled(model.loadingLater)
                }
            }
        }
    }

    private func note(_ text: String) -> some View {
        Text(text).foregroundStyle(Theme.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(24)
    }
}

/// "1 h 12 min" from an hour on (a whole journey's length), else "32 min".
/// From one shown time to another: by the minutes shown, so "06:03 – 06:13" is 10 min whatever their seconds are
/// (it read 9 min; automated testing, 2026-12-19)
func journeyMinutes(from a: Date, to b: Date) -> String {
    journeyMinutes((b.timeIntervalSinceReferenceDate / 60).rounded(.down) * 60 - (a.timeIntervalSinceReferenceDate / 60).rounded(.down) * 60)
}

func journeyMinutes(_ seconds: TimeInterval) -> String {
    let m = max(1, Int((seconds / 60).rounded()))
    return m >= 60 ? tr("\(m / 60) h \(m % 60) min") : tr("\(m) min")
}

extension Journey.Label {
    var title: String {
        switch self {
        case .fastest: tr("Fastest")
        case .hurry: tr("Hurry")
        case .fewestTransfers: tr("Fewest changes")
        case .leastWalking: tr("Least walking")
        case .robust: tr("Safe changes")
        case .walk: tr("Walk")
        }
    }
}

extension Journey {
    /// What its card says about it, "Hurry" first. With one vehicle there is nothing to change: "No changes" instead of
    /// how few or how safe they are.
    var tags: [String] {
        let direct = rides.count == 1
        var out: [String] = []
        if labels.contains(.hurry) { out.append(Label.hurry.title) }
        for l in labels where l != .hurry {
            let title = direct && (l == .fewestTransfers || l == .robust) ? tr("No changes") : l.title
            if !out.contains(title) { out.append(title) }
        }
        return out
    }
}

/// When and where the first vehicle leaves: its real time once it reports, the timetable's crossed out when it differs.
private struct FirstRide: View {
    let ride: Journey.Ride
    var body: some View {
        HStack(spacing: 4) {
            if ride.status == .late || ride.status == .early {
                Text(TimeFormat.clock(ride.scheduledDeparture)).strikethrough().foregroundStyle(Theme.secondary)
            }
            Text(TimeFormat.clock(ride.departure)).fontWeight(.semibold).foregroundStyle(Theme.color(ride.status))
            if ride.live { LiveIcon(size: 12).foregroundStyle(Theme.color(ride.status)) }
            Text(ride.from.name ?? "").foregroundStyle(Theme.secondary).lineLimit(1).padding(.leading, 2)
        }
        .font(.app(size: 15)).monospacedDigit()
    }
}

/// On that vehicle already: where to get off and when.
private struct GetOff: View {
    let ride: Journey.Ride
    var body: some View {
        HStack(spacing: 4) {
            Text("Get off at").foregroundStyle(Theme.secondary)
            Text(ride.to.name ?? "").fontWeight(.semibold).lineLimit(1)
            Text(TimeFormat.clock(ride.arrival)).fontWeight(.semibold).foregroundStyle(Theme.color(ride.arrivalStatus)).padding(.leading, 2)
            if ride.live { LiveIcon(size: 12).foregroundStyle(Theme.color(ride.arrivalStatus)) }
        }
        .font(.app(size: 15)).monospacedDigit()
    }
}

/// A journey's times, lines and first departure.
struct JourneySummary: View {
    let j: Journey
    var body: some View { JourneyCard(journey: j, now: .now, countdown: false, bare: true) }
}

struct JourneyCard: View {
    let journey: Journey
    let now: Date
    var countdown = true
    /// In the map's sheet: no card around it, no warnings (the page under it has them)
    var bare = false
    /// Another way on in a started journey: no hurry notice
    var onward = false
    /// The places in the legs of the vehicles that can't be caught: a red border on each
    var lost: Set<Int> = []

    var body: some View {
        let j = journey
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("\(TimeFormat.clock(leaves)) – \(TimeFormat.clock(j.arrival))").font(.app(size: 20, weight: .bold)).monospacedDigit()
                // In the map's sheet the duration follows the times: the corner is the X's once the sheet is pulled up
                if bare { duration }
                Spacer(minLength: 8)
                if !bare { duration }
            }
            let tags = j.tags
            if bare {
                // No caption here: the labels go beside the lines instead of on a row of their own
                HStack(alignment: .top, spacing: 6) { legs; Spacer(minLength: 4); chips(tags) }
            } else {
                legs
            }
            if let r = j.rides.first { if riding { GetOff(ride: r) } else { FirstRide(ride: r) } }
            if !bare, caption != nil || !tags.isEmpty {
                let text = caption.map { Text($0).font(.app(size: 13)).foregroundStyle(Theme.secondary).lineLimit(1) }
                // Side by side, or the tags under the caption rather than cutting it off
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 6) { text; Spacer(minLength: 4); chips(tags) }
                    VStack(alignment: .leading, spacing: 8) { text; HStack(spacing: 6) { chips(tags) } }
                }
            }
            if !bare { switch j.warning {
            case .hurry, .gone: if !onward { HurryNow(journey: j) }
            case .risky(let stop):
                Label(tr("Risky change at \(stopPhrase(stop, .at))"), systemImage: "exclamationmark.triangle.fill").font(.app(size: 13, weight: .medium)).foregroundStyle(.orange)
            case nil: EmptyView()
            } }
        }
        .padding(bare ? 0 : 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(bare ? Color.clear : Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(Rectangle())
    }

    /// Planned from the vehicle you are on: from now on, not from the stop it left last
    private var riding: Bool { !onward && journey.rides.first?.caught == true }
    private var leaves: Date { riding ? max(now, journey.departure) : journey.departure }

    private var duration: some View {
        Text(journeyMinutes(from: leaves, to: journey.arrival)).font(.app(size: 15, weight: .medium)).foregroundStyle(Theme.secondary)
    }

    private func chips(_ tags: [String]) -> some View {
        ForEach(tags, id: \.self) { t in
            Text(t).font(.app(size: 12, weight: .semibold)).foregroundStyle(Theme.accent).lineLimit(1)
                .padding(.horizontal, 8).padding(.vertical, 3).background(Theme.accent.opacity(0.12), in: Capsule())
        }
    }

    /// When to leave, and the walking of the whole journey to compare options by. Not on the chosen journey: there it read as
    /// one walk (its walks have their own minutes on the line above and in the list of stops).
    private var caption: String? {
        let walk = bare ? nil : tr("\(max(1, Int((Double(journey.walkS) / 60).rounded()))) min walk")
        // (on the vehicle already there is nothing to leave for)
        guard countdown, !riding else { return walk }
        let m = Int((journey.departure.timeIntervalSince(now) / 60).rounded(.down))
        return [m <= 0 ? tr("Leave now") : tr("Leave in \(m) min"), walk].compactMap { $0 }.joined(separator: " · ")
    }

    /// Walks of two minutes and more, and the lines
    private var legs: some View {
        HFlow(itemSpacing: 6, rowSpacing: 6) {
            ForEach(Array(parts.enumerated()), id: \.offset) { i, item in
                let (at, part) = item
                HStack(spacing: 6) {
                    if i > 0 { Image(systemName: "chevron.right").font(.app(size: 10, weight: .bold)).foregroundStyle(Theme.secondary.opacity(0.6)) }
                    switch part {
                    case .walk(let w):
                        HStack(spacing: 2) {
                            Image(systemName: "figure.walk").font(.app(size: 14))
                            Text("\(Int((Double(w.seconds) / 60).rounded(.up)))").font(.app(size: 13, weight: .medium)).monospacedDigit()
                        }
                        .foregroundStyle(Theme.secondary)
                    case .ride(let r):
                        LineBadge(line: r.line)
                            .overlay(alignment: .topTrailing) {
                                if r.delay >= 60, !lost.contains(at) { Circle().fill(Theme.late).frame(width: 8, height: 8).offset(x: 3, y: -3) }
                            }
                            .squeezeHighlight(lost.contains(at), color: TroubleChip.red, radius: 5, gap: 1)
                    }
                }
            }
        }
    }
    /// With each one's place in the legs
    private var parts: [(Int, Journey.Leg)] {
        Array(journey.legs.enumerated()).map { ($0.offset, $0.element) }.filter { if case .walk(let w) = $0.1 { w.seconds >= 120 || w.role == .direct } else { true } }
    }
}

extension Journey {
    /// The one warning a journey gets. Hurry: right now, to catch the first vehicle. Risky: a change later on that may not
    /// work out (nothing to hurry for yet).
    /// Gone: the first vehicle has left, or leaves before you can be at its stop even hurrying (only on a journey already
    /// being looked at: the list never offers one).
    enum Warning { case gone(stop: String, instead: Date?), hurry(Ride, missed: Date?), risky(stop: String) }
    /// Until when walking faster can still catch the first vehicle from where you start (shared/src/planner/usePlanner.ts)
    var hurryUntil: Date? {
        guard legs.count > 1, case .walk(let w) = legs[0], case .ride(let r) = legs[1] else { return nil }
        return r.departure.addingTimeInterval(-w.leastS(PlannerSettings().hurryFactor))
    }
    var warning: Warning? {
        for (i, leg) in legs.enumerated() {
            guard case .walk(let w) = leg, let c = w.connection else { continue }
            if w.role == .access, c.missed { return .gone(stop: w.to.name ?? "", instead: c.ifMissed) }
            if w.role == .access, c.needS > 0, i + 1 < legs.count, case .ride(let r) = legs[i + 1] { return .hurry(r, missed: c.ifMissed) }
            if w.role == .transfer, c.isRisky { return .risky(stop: w.to.name ?? "") }
        }
        return nil
    }
}

extension Journey.Connection {
    /// A change that needs a faster walk, or leaves little to spare
    var isRisky: Bool { needS > 0 || fragile }
}

/// "Normally a 7 min walk, but you have 5 min to reach the stop. That gets you there 5 min earlier" (`hurryText`): only for what has to be done now, catching the first vehicle.
/// Until walking faster can't catch it any more from where you start (`hurryUntil`): then you are on your way or won't make it, and
/// counting on to 0 helps neither. Never on the journey under way: its bar says what to do.
struct HurryNow: View {
    let journey: Journey
    private let active = ActiveJourney.shared
    @State private var over: Date?

    var body: some View { if active.model?.journey.id != journey.id { notice } }

    @ViewBuilder private var notice: some View {
        if case .gone(let stop, let instead) = journey.warning {
            // Said plainly, nothing to hurry for
            Text([tr("You can no longer catch it at \(stopPhrase(stop, .at))") + ".", instead.map { tr("You arrive at \(TimeFormat.clock($0)) instead") + "." }].compactMap { $0 }.joined(separator: " "))
                .font(.app(size: 13, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                .foregroundStyle(Theme.color(.late))
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.color(.late).opacity(0.1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        if case .hurry(let ride, let missed) = journey.warning, let until = journey.hurryUntil, until > Date(), over != until {
            TimelineView(.periodic(from: .now, by: 10)) { context in
                let left = max(1, Int(ride.departure.timeIntervalSince(max(context.date, journey.departure)) / 60))
                let stop = stopPhrase(ride.from.name ?? "", .reach), gain = journey.gainS.map { Int((Double($0) / 60).rounded()) } ?? 0
                let walk = if case .walk(let w)? = journey.legs.first { max(1, Int((Double(w.seconds) / 60).rounded())) } else { 0 }
                let later = journey.departure.timeIntervalSince(context.date) > 60, time = TimeFormat.clock(journey.departure)
                let first = walk > left ? (later ? tr("Normally a \(walk) min walk, but leaving at \(time) you have \(left) min to reach \(stop)") : tr("Normally a \(walk) min walk, but you have \(left) min to reach \(stop)"))
                    : (later ? tr("Leaving at \(time) you have \(left) min to reach \(stop)") : tr("You have \(left) min to reach \(stop)"))
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "figure.run").font(.app(size: 14, weight: .semibold))
                    Text([first + ".", gain > 0 ? tr("That gets you there \(gain) min earlier") + "." : nil, missed.map { tr("Miss it and you arrive at \(TimeFormat.clock($0))") + "." }].compactMap { $0 }.joined(separator: " "))
                        .font(.app(size: 13, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(Theme.accent)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.accent.opacity(0.1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .task(id: until) {
                try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))
                if !Task.isCancelled { over = until }
            }
        }
    }
}

/// A stop's name inside a sentence, without the metro and HÉV letters some names end in. In Hungarian the whole phrase, with its
/// article and ending: "a Batthyány térnél" (Hungarian.swift). A landmark added to it is left off, unless the setting is off (T-87).
func stopPhrase(_ name: String, _ form: Hungarian.Case) -> String {
    let short = UserDefaults.standard.object(forKey: Hungarian.shortKey) as? Bool ?? true
    return L10n.code == "hu" && !name.isEmpty ? Hungarian.shared.stop(name, form, short: short)
        : (short ? Hungarian.shared.shortened(name) : name).replacingOccurrences(of: #"\s+[MH](\s*\+\s*[MH])*$"#, with: "", options: .regularExpression)
}

/// A line as what you catch or miss: "M2", in Hungarian "az M2-est".
func linePhrase(_ line: String) -> String { L10n.code == "hu" && !line.isEmpty ? Hungarian.shared.line(line) : line }

/// Leave now, leave at or arrive by.
private struct PlanTimeSheet: View {
    @State var time: PlanTime
    let done: (PlanTime) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var mode = 0
    @State private var date = Date()

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                HStack(spacing: 8) {
                    ForEach(Array([tr("Leave now"), tr("Leave at"), tr("Arrive by")].enumerated()), id: \.offset) { i, title in
                        PillTab(title: title, on: mode == i) { mode = i }
                    }
                }
                .sensoryFeedback(.selection, trigger: mode)
                DatePicker("", selection: $date, in: Date().addingTimeInterval(-3600)...Date().addingTimeInterval(6 * 86_400), displayedComponents: [.date, .hourAndMinute])
                    .datePickerStyle(.wheel).labelsHidden()
                    .environment(\.locale, L10n.locale).environment(\.timeZone, TimeFormat.budapest)
                    .disabled(mode == 0).opacity(mode == 0 ? 0.3 : 1)
                Spacer(minLength: 0)
            }
            .padding(16)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { done(mode == 0 ? .now : mode == 1 ? .leave(date) : .arrive(date)); dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.height(360)])
        .onAppear {
            switch time {
            case .now: mode = 0
            case .leave(let t): mode = 1; date = t
            case .arrive(let t): mode = 2; date = t
            }
        }
    }
}

/// Choosing an end: my location, saved and recent places, stops, addresses.
struct PlacePicker: View {
    let title: LocalizedStringKey
    let recent: [PlanPlace]
    var saved: [SavedPlace] = []
    /// The address of a saved place is asked for: not where you are now
    var saving = false
    /// The start: the vehicle you are on can be one
    var start = false
    let pick: (PlanEnd) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var stops: [Station] = []
    /// What `stops` were looked up for: until the first answer the suggestions stay, and nothing is "not found" before it was looked for
    @State private var searched: String?
    @State private var addresses = AddressSearch()
    /// The address list's own height, and the room it is given: while you type that only grows, so the stops under it don't jump with every
    /// letter; it settles a second after the last change (web and Android: useHeldRows)
    @State private var listed: CGFloat = 0
    @State private var held: CGFloat = 0
    private struct Settling: Equatable { let text: String; let listed: CGFloat; let waiting: Bool }
    @State private var onMap = false
    @State private var onVehicle = false
    @FocusState private var focused: Bool

    private var searching: Bool { !text.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Theme.gap) {
                    SearchField(prompt: "Stop or address", text: $text).focused($focused)
                    if searching, searched != nil { found } else { suggestions }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(Theme.canvas)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .navigationDestination(isPresented: $onMap) { PointPicker(title: title) { pick(.place($0)) } }
            .navigationDestination(isPresented: $onVehicle) { VehicleFinderView { pick(.vehicle($0)) } }
        }
        .onAppear { focused = true }
        .task(id: Settling(text: text, listed: addresses.results.isEmpty ? 0 : listed, waiting: addresses.waiting)) {
            guard text.trimmingCharacters(in: .whitespaces).count >= 3 else { held = 0; return }
            guard !addresses.waiting else { return }
            // (nothing found has waited already, see AddressSearch)
            if !addresses.results.isEmpty { guard (try? await Task.sleep(for: .seconds(1))) != nil else { return } }
            withAnimation(.easeInOut(duration: 0.3)) { held = addresses.results.isEmpty ? 0 : listed }
        }
        .task(id: text) {
            addresses.search(text)
            guard searching else { stops = []; searched = nil; return }
            try? await Task.sleep(for: .milliseconds(120))
            guard !Task.isCancelled else { return }
            let answer = Array((await StopsSnapshotStore.shared.search(text) ?? []).prefix(12))
            guard !Task.isCancelled else { return }
            stops = answer; searched = text
        }
    }

    private var suggestions: some View {
        VStack(spacing: Theme.gap) {
            Card {
                VStack(spacing: 0) {
                    if !saving {
                        row(symbol: "location.fill", name: tr("My location")) { pick(.here) }
                        ForEach(saved) { s in
                            Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale).padding(.leading, 48)
                            row(symbol: s.isHome ? "house" : "mappin", name: s.title, detail: s.place.name) { pick(.place(s.end)) }
                        }
                    }
                    if start {
                        Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale).padding(.leading, 48)
                        row(symbol: "tram.fill", name: tr("The vehicle I’m on"), detail: tr("Found by your position")) { focused = false; onVehicle = true }
                    }
                    if !saving { Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale).padding(.leading, 48) }
                    row(symbol: "map", name: tr("Choose on the map")) { focused = false; onMap = true }
                }
            }
            if !recent.isEmpty {
                VStack(spacing: 0) {
                    SectionTitle("Recent")
                    Card {
                        RowList(data: recent, id: \.self) { p in
                            row(symbol: p.stationId == nil ? "mappin" : "clock", name: p.name, detail: p.detail) { pick(.place(p)) }
                        }
                    }
                }
                .headedSection()
            }
        }
    }

    private var layout: (addresses: Int, stops: Int) { AddressSearch.layout(text, places: addresses.waiting ? AddressSearch.rows : addresses.results.count) }

    @ViewBuilder private var found: some View {
        addressList
        stopList
        if addresses.failed { Text("Addresses can’t be searched right now.").font(.app(size: 13)).foregroundStyle(Theme.secondary) }
        else if searched == text && stops.isEmpty && addresses.results.isEmpty && !addresses.waiting && held == 0 { ContentUnavailableView.search(text: text) }
    }

    @ViewBuilder private var stopList: some View {
        if !stops.isEmpty {
            VStack(spacing: 0) {
                SectionTitle("Stops")
                Card {
                    RowList(data: Array(stops.prefix(layout.stops)), id: \.stationId, still: true) { st in
                        Button { pick(.place(PlanPlace(name: st.name, lat: st.lat, lon: st.lon, stationId: st.stationId))) } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(st.name).font(.app(size: 17, weight: .medium)).lineLimit(1)
                                LineBadges(lines: st.routes)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 10)
                        }
                        .buttonStyle(RowButtonStyle())
                    }
                }
            }
            .headedSection()
        }
    }

    @ViewBuilder private var addressList: some View {
        if addresses.waiting || !addresses.results.isEmpty || held > 0 {
            VStack(spacing: 0) {
                SectionTitle("Addresses and places")
                Card {
                    VStack(spacing: 0) {
                    if addresses.waiting {
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(0..<AddressSearch.rows, id: \.self) { _ in SkeletonBar(width: 200).frame(maxWidth: .infinity, minHeight: 62, alignment: .leading).padding(.horizontal, 16) }
                        }
                        .accessibilityHidden(true)
                    }
                    // By position: each answer is all new objects, and the rows stay where they are while their texts change
                    RowList(data: Array(addresses.results.prefix(layout.addresses).enumerated()), id: \.offset, still: true) { _, c in
                        row(symbol: "mappin", name: c.title, detail: c.subtitle, height: 62) { Task { if let p = await addresses.place(c) { pick(.place(p)) } } }
                    }
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { listed = $0; held = max(held, $0) }
                    .frame(minHeight: held, alignment: .top)
                }
            }
            .headedSection()
        }
    }

    private func row(symbol: String, name: String, detail: String? = nil, height: CGFloat? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                PlaceIcon(symbol: symbol, size: 20).foregroundStyle(Theme.accent).frame(width: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).font(.app(size: 17)).lineLimit(1)
                    if let detail, !detail.isEmpty { Text(detail).font(.app(size: 13)).foregroundStyle(Theme.secondary).lineLimit(1) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            // (as tall with one line of text as with two)
            .frame(minHeight: height)
        }
        .buttonStyle(RowButtonStyle())
    }
}
