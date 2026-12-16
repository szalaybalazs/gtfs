//
//  JourneyBar.swift
//  timetable
//
//  Journey mode (T-71): the started journey in a bar above the tabs, on every page; it opens into the whole journey, where the
//  rest can be swapped for another way on (web and Android: JourneyBar.tsx).
//

import SwiftUI

extension View {
    /// On the tabs: the journey's live times, the whole journey growing out of the bar, and from iOS 26.1 the bar in the
    /// system's own place above the tab bar. `tab`: the one showing.
    func journeyMode(tab: Int, _ space: Namespace.ID) -> some View { modifier(JourneyMode(tab: tab, space: space)) }

    /// On each tab's pages: before that an ordinary bar joined to the tab bar, as iOS 18 looks. Beside the pages, not over
    /// them, so nothing is covered, whatever the page.
    @ViewBuilder func journeyBarBelow(tab: Int, _ space: Namespace.ID) -> some View {
        if #available(iOS 26.1, *) { self } else { VStack(spacing: 0) { self; PlainJourneyBar(tab: tab, space: space) } }
    }

    /// Where the whole journey grows from, and shrinks back to
    fileprivate func journeySource(_ id: Int, _ space: Namespace.ID) -> some View {
        matchedTransitionSource(id: "journey-\(id)", in: space) { $0.clipShape(.rect(cornerRadius: 24)) }
    }
}

private struct JourneyMode: ViewModifier {
    let tab: Int
    let space: Namespace.ID
    @State private var active = ActiveJourney.shared
    /// The system's bar is one for every tab
    private var source: Int { if #available(iOS 26.1, *) { -1 } else { tab } }

    func body(content: Content) -> some View {
        accessory(content)
            .task(id: active.model.map(ObjectIdentifier.init)) { if let m = active.model { await active.run(m) } }
            .onChange(of: active.model?.journey) { active.keep() }
            .fullScreenCover(isPresented: $active.open) {
                if let m = active.model { WholeJourney(model: m).navigationTransition(.zoom(sourceID: "journey-\(source)", in: space)) }
            }
    }

    @ViewBuilder private func accessory(_ content: Content) -> some View {
        if #available(iOS 26.1, *) {
            content.tabViewBottomAccessory(isEnabled: active.model != nil) {
                if let m = active.model { JourneyBar(model: m, floating: true).padding(.leading, 10).padding(.trailing, 16).journeySource(-1, space) }
            }
        } else { content }
    }
}

private struct PlainJourneyBar: View {
    let tab: Int
    let space: Namespace.ID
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
                    .journeySource(tab, space)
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
    /// In the system's bar with round ends: the badge at its end follows the curve
    var floating = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 10)) { context in
            let j = model.journey, now = j.step(context.date), text = j.text(now, context.date)
            Button { ActiveJourney.shared.open = true } label: {
                HStack(spacing: 12) {
                    if let ride = now.step.ride { LineBadge(line: ride.line, pill: floating) }
                    else { Image(systemName: "figure.walk").font(.system(size: 20, weight: .medium)).foregroundStyle(Theme.accent).frame(minWidth: 40) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(text.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(.primary)
                        Text(text.detail).font(.system(size: 13, weight: text.tone == nil ? .regular : .medium)).foregroundStyle(text.tone ?? Theme.secondary)
                    }
                    .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.up").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.secondary)
                }
                .monospacedDigit().contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(tr("Your journey")): \(text.title), \(text.detail)"))
            .accessibilityAddTraits(.isButton)
        }
    }
}

/// From which ride on the rest is to be changed (its place in the legs)
private struct Swap: Hashable { let at: Int }

/// The whole journey, over the page. Stops and trips open inside it; swiping down shrinks it back into the bar.
private struct WholeJourney: View {
    let model: JourneyViewModel
    @State private var full = false
    @State private var swap: Swap?
    private let active = ActiveJourney.shared

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 10)) { context in
                let j = model.journey
                ScrollView {
                    VStack(spacing: 24) {
                        if let trouble = j.step(context.date).trouble { warning(trouble) }
                        JourneyMap(model: model, big: false, onSelect: { _ in full = true }, onMapTap: { full = true })
                            .frame(height: 180)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .accessibilityAddTraits(.isButton)
                        JourneyTimeline(model: model, swaps: JourneySwaps(at: { j.canSwap(at: $0, context.date) }, pick: { swap = Swap(at: $0) }))
                    }
                    .padding(16)
                }
                .navigationTitle("\(TimeFormat.clock(j.departure)) – \(TimeFormat.clock(j.arrival))")
            }
            .background(Theme.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("End") { finish() }.tint(Theme.late) }
                ToolbarItem(placement: .topBarTrailing) { Button("Close", systemImage: "chevron.down") { active.open = false } }
            }
            .navigationDestination(item: $swap) { RestList(model: model, swap: $0) { swap = nil } }
            .transitDestinations()
        }
        // Swiping down puts it back into the bar, from the pages opened inside it too: the handle is there to say so.
        // Open question (owner, 2026-12-16): is that clear enough on those pages, or should they not be dismissed this way at
        // all (`.interactiveDismissDisabled()` while one is open)?
        .overlay(alignment: .top) {
            Capsule().fill(Theme.secondary.opacity(0.4)).frame(width: 36, height: 5).offset(y: -2).allowsHitTesting(false).accessibilityHidden(true)
        }
        .task(id: ObjectIdentifier(model)) { await model.follow() }
        .task(id: ObjectIdentifier(model)) { await model.walks() }
        .journeyFullMap(model, isPresented: $full)
    }

    /// Back to the page first: without its journey there would be nothing to draw on the way
    private func finish() {
        active.open = false
        Task {
            try? await Task.sleep(for: .milliseconds(500))
            if active.model === model { withAnimation { active.end() } }
        }
    }

    private func warning(_ trouble: JourneyTrouble) -> some View {
        Button { swap = Swap(at: trouble.at) } label: {
            HStack(spacing: 12) {
                Text(trouble.text).font(.system(size: 15, weight: .medium)).foregroundStyle(trouble.color)
                    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                Text("Other ways on").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

/// The other ways on from a change: picking one puts it in the place of the rest of the journey.
private struct RestList: View {
    let model: JourneyViewModel
    let swap: Swap
    let done: () -> Void
    @State private var ways: [ActiveJourney.Way]?
    private let active = ActiveJourney.shared

    private var from: String { model.journey.ride(at: swap.at)?.from.name ?? "" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(tr("Other ways from \(from)")).font(.system(size: 20, weight: .bold)).padding(.horizontal, 4)
                if let ways {
                    if ways.isEmpty { Text("No other way found.").font(.system(size: 15)).foregroundStyle(Theme.secondary).padding(.horizontal, 4) }
                    ForEach(ways) { way in
                        Button { active.take(way, for: model); done() } label: { JourneyCard(journey: way.rest, now: .now, countdown: false) }.buttonStyle(.plain)
                    }
                } else { Card { SkeletonDepartureRows(count: 3) } }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle("Other ways on")
        .navigationBarTitleDisplayMode(.inline)
        .task { await active.ways(model, at: swap.at) { ways = $0 } }
    }
}

extension JourneyTrouble {
    var color: Color { kind == .risky ? .orange : Theme.late }
    var text: String {
        let line = ride.line.shortName ?? ride.line.routeId, stop = stopPhrase(ride.from.name ?? "")
        return switch kind {
        case .cancelled: tr("\(line) is cancelled")
        case .missed: tr("You won’t catch \(line) at \(stop)")
        case .risky: tr("Risky change at \(stop)")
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
            title = n <= 0 ? tr("Leave now") : tr("Leave in \(n) min")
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
