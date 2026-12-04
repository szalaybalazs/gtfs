//
//  MapCards.swift
//  timetable
//
//  The map's bottom sheet for a tapped vehicle or stop: its page's header card, then the rest of that page when pulled up.
//  Used by the main map and by a trip's map (web/src/components/MapCard.tsx).
//

import SwiftUI

enum MapSelection: Equatable {
    case vehicle(String)
    case station(String, stopId: String?)
}

/// A stop/trip link on a page (inside the map's sheet it pushes inside the sheet, so Back returns to it).
struct TransitLink<Value: Hashable, Label: View>: View {
    let value: Value
    @ViewBuilder let label: Label
    var body: some View { NavigationLink(value: value) { label } }
}

struct CardExpand { let run: () -> Void }

private struct CardExpandedKey: EnvironmentKey { static let defaultValue = false }
private struct CardPageHiddenKey: EnvironmentKey { static let defaultValue = false }
private struct CardExpandKey: EnvironmentKey { static let defaultValue = CardExpand {} }
extension EnvironmentValues {
    /// The sheet is pulled up: the card shows its whole page
    var cardExpanded: Bool { get { self[CardExpandedKey.self] } set { self[CardExpandedKey.self] = newValue } }
    /// The page is mounted under a small card but not shown: its once-a-second clocks pause
    var cardPageHidden: Bool { get { self[CardPageHiddenKey.self] } set { self[CardPageHiddenKey.self] = newValue } }
    var cardExpand: CardExpand { get { self[CardExpandKey.self] } set { self[CardExpandKey.self] = newValue } }
}

/// The card has a page to pull up into
private struct CardExpandableKey: PreferenceKey {
    static var defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

private struct CardHeightKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

extension View {
    /// The tapped vehicle or stop in a bottom sheet over the map (usable behind it at the small size). A swipe up or the
    /// card's button pulls it to full height, a swipe down lowers it, another closes it; the X closes it from either.
    func mapCardSheet<Card: View>(selection: Binding<MapSelection?>, @ViewBuilder card: @escaping (MapSelection) -> Card) -> some View {
        modifier(MapCardSheet(selection: selection, card: card))
    }
}

private struct MapCardSheet<Card: View>: ViewModifier {
    @Binding var selection: MapSelection?
    let card: (MapSelection) -> Card
    /// The last selection, kept while the sheet slides away (an empty sheet would snap to small instead of closing)
    @State private var shown: MapSelection?
    @State private var path = NavigationPath()
    @State private var height: CGFloat = 200
    @State private var detent: PresentationDetent = .height(200)
    @State private var expandable = false
    @State private var scrolled = false
    @State private var fade: Double = 1
    /// The sheet's height right now, every frame of a drag or animation
    @State private var sheetHeight: CGFloat = 0
    /// The sheet's height at full size (measured once it is there; a guess before)
    @State private var fullHeight: CGFloat = UIScreen.main.bounds.height * 0.8
    /// 0 at the small size, 1 at full height, following the sheet as it moves
    private var progress: CGFloat {
        guard expandable, fullHeight > height + 1 else { return 0 }
        return min(1, max(0, (sheetHeight - height) / (fullHeight - height)))
    }
    private var small: PresentationDetent { .height(height) }
    private var expanded: Bool { detent == .large && expandable }
    /// Above the card: clear of the grabber when small
    private static var top: CGFloat { 14 }
    private static var bottom: CGFloat { 6 }
    /// The full-height sheet's bar with Close; the small sheet has none
    private static var bar: CGFloat { 36 }
    private static var topID: String { "cardTop" }

    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(get: { selection != nil }, set: { if !$0 { selection = nil } }), onDismiss: {
            path = NavigationPath()
            detent = small
            shown = nil
        }) {
            NavigationStack(path: $path) {
                // One card for small and full height: the header stays the same view, the page grows under it
                ScrollViewReader { proxy in
                ScrollView {
                    if let shown = selection ?? shown {
                        card(shown)
                            .id(Self.topID)
                            .opacity(fade)
                            .padding(.horizontal, 16)
                            .padding(.top, Self.top)
                            // Room for the shift below, so the end of the page isn't cut off
                            .padding(.bottom, Self.bottom + Self.bar)
                            // Slides under the bar as the sheet grows, with it (an offset, not a relayout)
                            .offset(y: (Self.bar - Self.top + 4) * progress)
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .scrollDisabled(!expanded)
                // Lowered from full height by any path: back to the top card, sliding with the sheet
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 1 } action: { _, s in scrolled = s }
                // Lowered from full height while scrolled: fade out, jump to the top unseen, fade back in (no second motion)
                .onChange(of: detent) { _, d in
                    guard d != .large else { fade = 1; return }
                    guard scrolled else { return }
                    withAnimation(.easeOut(duration: 0.12)) { fade = 0 } completion: {
                        var t = Transaction(); t.disablesAnimations = true
                        withTransaction(t) { proxy.scrollTo(Self.topID, anchor: .top) }
                        withAnimation(.easeIn(duration: 0.2)) { fade = 1 }
                    }
                }
                }
                // Full height only: a bar with Close over the content. Staggered: it fades in over the last half of the
                // way up and out over the first half of the way down, while the card is clear of it
                .overlay(alignment: .top) {
                    HStack {
                        Spacer()
                        Button(tr("Close")) { selection = nil }
                            .font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.accent)
                    }
                    .frame(height: Self.bar)
                    .padding(.horizontal, 20)
                    .background(expanded ? Theme.canvas : Theme.surface)
                    .opacity(Double(max(0, progress * 2 - 1)))
                    .allowsHitTesting(expanded)
                    .accessibilityHidden(!expanded)
                }
                .background(expanded ? Theme.canvas : Theme.surface)
                .environment(\.headerBare, !expanded)
                .toolbar(.hidden, for: .navigationBar)
                .transitDestinations()
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in
                sheetHeight = h
                // The tallest it has been at full size: a mid-animation height never counts as full
                if detent == .large, h > fullHeight { fullHeight = h }
            }
            .environment(\.cardExpanded, expanded)
            .environment(\.cardExpand, CardExpand { detent = .large })
            .onPreferenceChange(CardHeightKey.self) { h in
                // The header and button only (the page under them never changes it), so pulling up or down doesn't retarget the detent
                let full = h + Self.top + Self.bottom
                guard h > 0, detent != .large, selection != nil, abs(full - height) > 0.5 else { return }
                withAnimation(.easeInOut(duration: 0.25)) {
                    height = full
                    detent = .height(full)
                }
            }
            .onAppear { shown = selection }
            .onPreferenceChange(CardExpandableKey.self) { expandable = $0 }
            .onChange(of: selection) { old, new in
                // Another vehicle or stop: the same sheet, back at the small size
                if let new { shown = new }
                guard old != nil, new != nil, old != new else { return }
                path = NavigationPath()
                detent = small
            }
            .onChange(of: detent) { _, d in if d != .large { path = NavigationPath() } }
            .presentationDetents(expandable ? [small, .large] : [small], selection: $detent)
            .presentationDragIndicator(.visible)
            .presentationContentInteraction(.resizes)
            .presentationBackgroundInteraction(.enabled(upThrough: small))
        }
    }
}

extension View {
    /// What sets the small sheet's height: a card's header and button
    func cardSmallPart() -> some View {
        background(GeometryReader { Color.clear.preference(key: CardHeightKey.self, value: $0.size.height) })
    }

    /// The page under a card: always mounted and laid out at its full size, only hidden while small, so pulling up or down
    /// changes no layout (a height from zero made the trip map and every row lay out and draw mid-animation: 200-600 ms stalls)
    func cardPage(_ expanded: Bool) -> some View {
        environment(\.cardPageHidden, !expanded)
            .opacity(expanded ? 1 : 0).allowsHitTesting(expanded).accessibilityHidden(!expanded)
    }
}

/// The small card's full-width button: pulls the sheet up.
private struct ExpandButton: View {
    let title: String
    let hidden: Bool
    @Environment(\.cardExpand) private var expand

    var body: some View {
        // inset like the header's content, which has no card surface while the sheet is small
        button.padding(.horizontal, 16).opacity(hidden ? 0 : 1).allowsHitTesting(!hidden).accessibilityHidden(hidden)
    }

    private var button: some View {
        Button { expand.run() } label: {
            Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                .frame(maxWidth: .infinity, minHeight: 50)
                .background(Theme.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

/// A vehicle: its trip's header card; pulled up, the trip page under it.
struct VehicleCard: View {
    let vehicle: Vehicle
    @Environment(\.cardExpanded) private var expanded
    @State private var model = TripViewModel()
    @State private var modelTrip: String?

    var body: some View {
        VStack(spacing: 12) {
            VStack(spacing: 8) {
                TripHeader(model: model, tripId: vehicle.tripId, serviceDate: vehicle.serviceDate, mapVehicle: vehicle)
                if tripTarget != nil { ExpandButton(title: tr("Open trip"), hidden: expanded) }
            }
            .cardSmallPart()
            // The page over the hidden button's place, so neither moves the header
            if let target = tripTarget {
                TripBody(target: target, model: model).cardPage(expanded).padding(.top, -50)
            }
        }
        .preference(key: CardExpandableKey.self, value: tripTarget != nil)
        .task(id: vehicle.tripId) {
            if modelTrip != vehicle.tripId { model = TripViewModel(); modelTrip = vehicle.tripId }
            guard let target = tripTarget else { return }
            await model.run(tripId: target.tripId, serviceDate: target.serviceDate)
        }
    }

    private var tripTarget: TripTarget? {
        guard let tripId = vehicle.tripId, let date = vehicle.serviceDate else { return nil }
        return TripTarget(tripId: tripId, serviceDate: date, route: vehicle.route, headsign: vehicle.headsign)
    }
}

/// A stop or stop group: its header card; pulled up, its departures page under it.
struct StopCard: View {
    let stationId: String
    let stopId: String?
    /// Already known (the main map); otherwise loaded here (a trip's map only has the stop's id).
    var station: Station? = nil
    var fallbackName: String? = nil
    /// On a trip's map: when the trip is at this stop
    var time: (at: Date, status: RealtimeStatus)? = nil
    @Environment(\.cardExpanded) private var expanded
    @State private var loaded: Station?
    private var shown: Station? { station ?? loaded }
    private var platform: Platform? { shown?.platforms.first { $0.stopId == stopId } }

    var body: some View {
        VStack(spacing: 12) {
            VStack(spacing: 8) {
            if let platform {
                StopHeader(name: platform.name ?? shown?.name, headsigns: platform.headsigns, routes: platform.routes, time: time)
            } else if let shown, stopId == nil {
                StopHeader(name: shown.name, note: tr("\(shown.platforms.filter { !$0.routes.isEmpty }.count) stops in this group"),
                           routes: shown.routes, compact: true, time: time)
            } else {
                StopHeader(name: shown?.name ?? fallbackName, routes: [], time: time)
            }
                ExpandButton(title: tr("Departures"), hidden: expanded)
            }
            .cardSmallPart()
            StationDetailView(target: StationTarget(stationId: stationId, from: stopId), embedded: true)
                .cardPage(expanded).padding(.top, -50)
        }
        .preference(key: CardExpandableKey.self, value: true)
        .task(id: stationId) {
            guard station == nil else { return }
            loaded = nil
            let m = StationViewModel()
            await m.load(id: stationId)
            loaded = m.station
        }
    }
}
