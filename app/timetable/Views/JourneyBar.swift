//
//  JourneyBar.swift
//  timetable
//
//  Journey mode (T-71): the started journey in a bar above the tabs, on every page; it opens the whole journey, where the
//  rest can be swapped for another way on (web and Android: JourneyBar.tsx).
//

import SwiftUI

extension View {
    /// On the tabs: the journey's live times, the whole journey in a sheet, and from iOS 26.1 the bar in the system's own place
    /// above the tab bar
    func journeyMode() -> some View { modifier(JourneyMode()) }

    /// On each tab's pages: before that an ordinary bar joined to the tab bar, as iOS 18 looks. Beside the pages, not over
    /// them, so nothing is covered, whatever the page.
    @ViewBuilder func journeyBarBelow() -> some View {
        if #available(iOS 26.1, *) { self } else { VStack(spacing: 0) { self; PlainJourneyBar() } }
    }
}

private struct JourneyMode: ViewModifier {
    @State private var active = ActiveJourney.shared
    @Namespace private var space

    func body(content: Content) -> some View {
        accessory(content)
            .task(id: active.model.map(ObjectIdentifier.init)) { if let m = active.model { await active.run(m) } }
            .onChange(of: active.model?.journey) { active.keep(); active.show() }
            // The system's own sheet: it closes as every sheet does, also from the pages opened inside it
            .sheet(isPresented: $active.open) {
                if let m = active.model { grown(WholeJourney(model: m).presentationDetents([.large]).presentationDragIndicator(.visible)) }
            }
    }

    /// Out of the system's bar, and back into it
    @ViewBuilder private func grown(_ sheet: some View) -> some View {
        if #available(iOS 26.1, *) { sheet.navigationTransition(.zoom(sourceID: "journey", in: space)) } else { sheet }
    }

    @ViewBuilder private func accessory(_ content: Content) -> some View {
        if #available(iOS 26.1, *) {
            content.tabViewBottomAccessory(isEnabled: active.model != nil) {
                if let m = active.model { JourneyBar(model: m).padding(.leading, 16).padding(.trailing, 16).matchedTransitionSource(id: "journey", in: space) }
            }
        } else { content }
    }
}

private struct PlainJourneyBar: View {
    private let active = ActiveJourney.shared
    /// It would stand on the keyboard, in the way of what is being searched for
    @State private var typing = false

    var body: some View {
        // (a view even while there is no bar: the keyboard's news would not be heard otherwise)
        VStack(spacing: 0) {
            if let m = active.model, !typing {
                JourneyBar(model: m)
                    .padding(.horizontal, 16).frame(minHeight: 56)
                    .background(Theme.surface)
                    .overlay(alignment: .top) { Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale) }
                    .transition(.move(edge: .bottom))
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in typing = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in typing = false }
    }
}

/// What to do now and by when; where, or what is wrong.
private struct JourneyBar: View {
    let model: JourneyViewModel

    var body: some View {
        TimelineView(.periodic(from: .now, by: 10)) { context in
            let j = model.journey, now = j.step(context.date), text = j.text(now, context.date)
            Button { ActiveJourney.shared.open = true } label: {
                HStack(spacing: 12) {
                    if let ride = now.step.ride { LineBadge(line: ride.line).squeezeHighlight(now.trouble.map { $0.kind != .risky && $0.ride == ride } ?? false, color: TroubleChip.red, radius: 5, gap: 1) }
                    else { Image(systemName: "figure.walk").font(.app(size: 20, weight: .medium)).foregroundStyle(Theme.accent).frame(minWidth: 40) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(text.title).font(.app(size: 15, weight: .semibold)).foregroundStyle(.primary)
                        HStack(spacing: 5) {
                            if let tone = text.tone { Circle().fill(tone).frame(width: 8, height: 8) }
                            Text(text.detail).font(.app(size: 13, weight: text.tone == nil ? .regular : .medium)).foregroundStyle(text.tone == nil ? Theme.secondary : Color.primary)
                        }
                    }
                    .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.up").font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.secondary)
                }
                .monospacedDigit().contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // Pulled up, it opens too (a sheet can't follow the finger before it is there)
            .simultaneousGesture(DragGesture(minimumDistance: 12).onChanged { if $0.translation.height < -12 { ActiveJourney.shared.open = true } })
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(tr("Your journey")): \(text.title), \(text.detail)"))
            .accessibilityAddTraits(.isButton)
        }
    }
}

/// From which ride on the rest is to be changed (its place in the legs)
private struct Swap: Hashable { let at: Int }

/// The whole journey, over the page. Stops and trips open inside it.
private struct WholeJourney: View {
    let model: JourneyViewModel
    @State private var full = false
    @State private var path = NavigationPath()
    private let active = ActiveJourney.shared

    var body: some View {
        NavigationStack(path: $path) {
            TimelineView(.periodic(from: .now, by: 10)) { context in
                let j = model.journey
                ScrollView {
                    VStack(spacing: Theme.gap) {
                        if let trouble = j.step(context.date).trouble { warning(trouble, context.date) }
                        JourneyMap(model: model, big: false, onSelect: { _ in full = true }, onMapTap: { full = true })
                            .frame(height: 220)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .accessibilityAddTraits(.isButton)
                        JourneyTimeline(model: model, swaps: JourneySwaps(at: { j.canSwap(at: $0, context.date) }, pick: { path.append(Swap(at: $0)) }))
                        end
                    }
                    .padding(16)
                }
                .navigationTitle("\(TimeFormat.clock(j.departure)) – \(TimeFormat.clock(j.arrival))")
            }
            .background(Theme.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Close", systemImage: "chevron.down") { active.open = false } }
            }
            .navigationDestination(for: Swap.self) { RestList(model: model, swap: $0) { if !path.isEmpty { path.removeLast() } } }
            .transitDestinations()
        }
        .task(id: ObjectIdentifier(model)) { await model.follow() }
        .task(id: ObjectIdentifier(model)) { await model.walks() }
        .journeyFullMap(model, isPresented: $full)
        .onChange(of: active.home) { full = false; path = NavigationPath() }
        .onChange(of: active.asked, initial: true) {
            guard let at = active.asked else { return }
            active.asked = nil
            guard model.journey.canSwap(at: at, Date()) else { return }
            full = false
            path = NavigationPath()
            path.append(Swap(at: at))
        }
    }

    /// Under the journey: at the top it was taken for the way back (owner, 2026-12-16)
    private var end: some View {
        Button { finish() } label: {
            Text("End journey").font(.app(size: 17, weight: .semibold)).foregroundStyle(Theme.late)
                .frame(maxWidth: .infinity).padding(.vertical, 14)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    /// Back to the page first: without its journey there would be nothing to draw on the way
    private func finish() {
        active.open = false
        Task {
            try? await Task.sleep(for: .milliseconds(500))
            if active.model === model { withAnimation { active.end() } }
        }
    }

    private func warning(_ trouble: JourneyTrouble, _ now: Date) -> some View {
        VStack(spacing: 0) {
        Button { path.append(Swap(at: trouble.at)) } label: {
            HStack(spacing: 12) {
                // The state as a solid chip, the sentence in the text's own colour: coloured text didn't read, least of all in the dark (owner, 2026-12-18)
                VStack(alignment: .leading, spacing: 6) {
                    TroubleChip(word: trouble.word, risky: trouble.kind == .risky)
                    Text(trouble.text(chip: true)).font(.app(size: 15, weight: .medium)).foregroundStyle(.primary).multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text("Other ways on").font(.app(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        if Journey.canCatch(trouble, now) {
            Divider()
            Button { withAnimation { active.caught(trouble.ride) } } label: {
                Text("I caught it").font(.app(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                    .frame(maxWidth: .infinity).padding(.horizontal, 16).padding(.vertical, 12)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// The other ways on from a change: picking one puts it in the place of the rest of the journey.
private struct RestList: View {
    let model: JourneyViewModel
    let swap: Swap
    let done: () -> Void
    @State private var ways: [ActiveJourney.Way]?
    /// Sooner vehicles: how many times they were asked for
    @State private var pages = 0
    /// The way tapped: nothing changes before OK (owner, 2026-12-23)
    @State private var picked: ActiveJourney.Way?
    @State private var earlier: (left: [ActiveJourney.Way], ahead: [ActiveJourney.Way], more: Bool)?
    private var asked: Bool { pages > 0 }
    private let active = ActiveJourney.shared

    private var from: String { model.journey.ride(at: swap.at)?.from.name ?? "" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(tr("Other ways from \(stopPhrase(from, .from))")).font(.app(size: 20, weight: .bold)).padding(.horizontal, 4)
                if ways != nil, !asked || earlier?.more == true {
                    Button { pages += 1 } label: {
                        Label("Earlier departures", systemImage: "chevron.up").font(.app(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                if asked { sooner }
                if let now = model.journey.restNow(swap.at) {
                    // What it does now, to compare arrivals with: the one chosen until another is
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Your plan").font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.secondary).padding(.horizontal, 4)
                        Button { picked = nil } label: { JourneyCard(journey: now, now: .now, countdown: false, onward: true, lost: Set(model.journey.legs.indices.filter { $0 >= swap.at && model.journey.lost(at: $0) }.map { $0 - swap.at }))
                            .squeezeHighlight(picked == nil) }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(picked == nil ? .isSelected : [])
                    }
                }
                if let ways {
                    if asked, earlier != nil, !ways.isEmpty { heading("Later") }
                    if ways.isEmpty { Text("No other way found.").font(.app(size: 15)).foregroundStyle(Theme.secondary).padding(.horizontal, 4) }
                    cards(ways)
                } else { Card { SkeletonDepartureRows(count: 3) } }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle("Other ways on")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("OK") {
                    if let picked { active.take(picked, for: model) }
                    done()
                }
                .fontWeight(.semibold).disabled(picked == nil)
            }
        }
        .task { await active.ways(model, at: swap.at) { ways = $0 } }
        .task(id: pages) { if asked { await active.earlier(model, at: swap.at, others: ways ?? [], shown: pages * JourneyEarlier.page) { earlier = ($0, $1, $2) } } }
    }

    /// Those that have left (you may be on one), and those you can still catch before the one chosen
    @ViewBuilder private var sooner: some View {
        if let earlier {
            if earlier.left.isEmpty, earlier.ahead.isEmpty { Text("No earlier departures.").font(.app(size: 15)).foregroundStyle(Theme.secondary).padding(.horizontal, 4) }
            if !earlier.left.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    heading("Already left")
                    Text("On one of these? Choose it and your journey goes on from there.").font(.app(size: 13)).foregroundStyle(Theme.secondary).padding(.horizontal, 4)
                }
                cards(earlier.left)
            }
            if !earlier.ahead.isEmpty { heading("Not left yet"); cards(earlier.ahead) }
        } else { Card { SkeletonDepartureRows(count: 2) } }
    }

    private func heading(_ text: LocalizedStringKey) -> some View {
        Text(text).font(.app(size: 17, weight: .semibold)).padding(.horizontal, 4).padding(.top, 4)
    }

    private func cards(_ ways: [ActiveJourney.Way]) -> some View {
        ForEach(ways) { way in
            Button { picked = way } label: { JourneyCard(journey: way.rest, now: .now, countdown: false, onward: true).squeezeHighlight(picked?.id == way.id) }
                .buttonStyle(.plain)
                .accessibilityAddTraits(picked?.id == way.id ? .isSelected : [])
        }
    }
}

extension JourneyTrouble {
    var color: Color { kind == .risky ? TroubleChip.amber : TroubleChip.red }
    /// The state in a word, for the chip
    var word: String {
        switch kind {
        case .cancelled: tr("Cancelled")
        case .missed: tr("Missed")
        case .risky: tr("Risky")
        }
    }
    var text: String { text(chip: false) }
    /// `chip`: its word stands beside it, so a risky change doesn't say it again (Hungarian)
    func text(chip: Bool) -> String {
        let line = ride.line.shortName ?? ride.line.routeId, stop = stopPhrase(ride.from.name ?? "", .at)
        return switch kind {
        case .cancelled: tr("\(line) is cancelled")
        case .missed: tr("You won’t catch \(linePhrase(line)) at \(stop)")
        case .risky: chip ? tr("Risky change at \(stop) (beside its chip)") : tr("Risky change at \(stop)")
        }
    }
}

extension Journey {
    var destination: String {
        let name = switch legs.last { case .walk(let w)?: w.to.name; case .ride(let r)?: r.to.name; case nil: String?.none }
        return name ?? tr("Destination")
    }

    /// The bar's two lines; `tone`: what is wrong, when `detail` says that
    func text(_ state: (step: JourneyStep, trouble: JourneyTrouble?), _ now: Date) -> (title: String, detail: String, tone: Color?) {
        func left(_ d: Date) -> Int { Int((d.timeIntervalSince(now) / 60).rounded(.down)) }
        let to = destination
        var title: String, detail: String, here = false
        switch state.step {
        case .leave(_, let ride, let until):
            let n = left(until)
            // (hours away, a journey for another day: the time, not "Leave in 3,240 min")
            title = n <= 0 ? tr("Leave now") : n >= 120 ? tr("Leave at \(TimeFormat.clock(until))") : tr("Leave in \(n) min")
            detail = ride.map { "\(TimeFormat.clock($0.departure)) · \($0.from.name ?? "")" } ?? to
        case .board(let at, let ride, let walk):
            let n = left(ride.departure)
            title = n < 0 ? tr("It has left") : n == 0 ? tr("Leaves now") : tr("Leaves in \(n) min")
            detail = [walk.flatMap { $0.seconds >= 60 ? tr("\(Int((Double($0.seconds) / 60).rounded())) min walk") : nil }, ride.from.name].compactMap { $0 }.joined(separator: " · ")
            here = at == state.trouble?.at
        case .ride(_, let ride, let next):
            let n = left(ride.arrival)
            title = n <= 0 ? tr("Get off now") : tr("Get off in \(n) min")
            detail = [ride.to.name, next.map { tr("then \($0.line.shortName ?? $0.line.routeId) at \(TimeFormat.clock($0.departure))") }].compactMap { $0 }.joined(separator: " · ")
            here = true
        case .walk(let until):
            title = tr("\(max(1, left(until))) min to go")
            detail = to
        case .there:
            title = tr("You’re there")
            detail = to
        }
        // A tight change is said once you are on your way to it: before that, where to board matters more
        if let t = state.trouble, t.kind != .risky || here { return (title, t.text, t.color) }
        return (title, detail, nil)
    }
}
