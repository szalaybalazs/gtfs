//
//  MapCards.swift
//  timetable
//
//  The map's bottom sheet for a tapped vehicle or stop: its page's header card, then the rest of that page.
//  Used by the main map and by a trip's map (web/src/components/MapCard.tsx).
//

import SwiftUI

enum MapSelection: Equatable {
    case vehicle(String)
    case station(String, stopId: String?)
    /// A planned journey (on its own map)
    case journey
}

/// A stop/trip link on a page (inside the map's sheet it pushes inside the sheet, so Back returns to it).
struct TransitLink<Value: Hashable, Label: View>: View {
    let value: Value
    @ViewBuilder let label: Label
    var body: some View { NavigationLink(value: value) { label } }
}

/// The stop page under a card shows the timetable (the card's header then uses its colours)
struct TimetableShownKey: PreferenceKey {
    static var defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

/// When the real times of the stop page under a card were sent (its header shows their age)
struct UpdatedKey: PreferenceKey {
    static var defaultValue: Date? { nil }
    static func reduce(value: inout Date?, nextValue: () -> Date?) { value = value ?? nextValue() }
}

/// The card is only its header, with no page under it (a vehicle on no trip): the sheet stays low
struct CardHeaderOnlyKey: PreferenceKey {
    static var defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

extension View {
    /// The tapped vehicle or stop in a bottom sheet over the map (usable behind it at the low height). The sheet is the
    /// system's own: it opens low, with the header and the first rows showing, and a swipe up anywhere on it raises it.
    func mapCardSheet<Card: View>(selection: Binding<MapSelection?>, @ViewBuilder card: @escaping (MapSelection) -> Card) -> some View {
        modifier(MapCardSheet(selection: selection, card: card))
    }
}

/// One page at both heights: nothing in it knows how high the sheet is, so dragging changes no view. (It used to swap its
/// look part-way: background, header, a button turning into the heading. Each swap redrew the page under the finger.)
private struct MapCardSheet<Card: View>: ViewModifier {
    @Binding var selection: MapSelection?
    let card: (MapSelection) -> Card
    /// The last selection, kept while the sheet slides away
    @State private var shown: MapSelection?
    @State private var path = NavigationPath()
    /// How high the sheet is. Not view state: the system writes it the moment the finger lets go, and a state change there
    /// redraws the whole card in the first frame of the sheet's own animation (one frame late: a jump, seen at 60 fps).
    /// So a drag changes nothing SwiftUI looks at, and what follows from the new height waits until the sheet is there.
    @State private var height = Height()
    /// Raised when we change the height ourselves: only then does SwiftUI have to read it again
    @State private var asked = 0
    /// Raised when the sheet was lowered by hand: back to the top of the card
    @State private var lowered = 0
    @State private var headerOnly = false
    /// The header and about three rows
    static var low: PresentationDetent { .fraction(MapCardHeight.low) }
    static var header: PresentationDetent { .height(170) }
    private var small: PresentationDetent { headerOnly ? Self.header : Self.low }
    private static var topID: String { "cardTop" }

    private final class Height { var detent = MapCardSheet.low }
    private var detent: PresentationDetent { height.detent }
    private func set(_ d: PresentationDetent) {
        guard d != height.detent else { return }
        height.detent = d
        asked += 1
    }
    /// The system's side: read when we asked for a height, written when a drag ends
    private var dragged: Binding<PresentationDetent> {
        Binding(get: { height.detent }, set: { d in
            guard d != height.detent else { return }
            height.detent = d
            Task { @MainActor in
                // (the sheet's own animation first: nothing of ours runs in its frames)
                try? await Task.sleep(for: .milliseconds(450))
                guard height.detent == d else { return }
                if d == .large {
                    // Raised, a stop counts as opened (they come first in search); a tap on the map alone doesn't
                    if case .station(let id, _) = selection, let s = await StopsSnapshotStore.shared.station(id) { Usage.recordVisit("station:\(s.stationId)") }
                } else {
                    // Lowering the sheet leaves a page opened from a row, and goes back to the header
                    if !path.isEmpty { path = NavigationPath() }
                    lowered += 1
                }
            }
        })
    }

    /// The sheet's page stack. A page opened from a row asks for the whole height in the same update as the push, so the sheet
    /// grows while the page slides in (not after it has landed in the low sheet), and the page is first laid out at full height.
    private var pushed: Binding<NavigationPath> {
        Binding(get: { path }, set: { p in
            if p.count > path.count { set(.large) }
            path = p
        })
    }

    func body(content: Content) -> some View {
        // (read here, so that a height we asked for is handed to the sheet)
        let _ = asked
        return content.sheet(isPresented: Binding(get: { selection != nil }, set: { if !$0 { selection = nil } }), onDismiss: {
            path = NavigationPath()
            set(small)
            shown = nil
        }) {
            NavigationStack(path: pushed) {
                ScrollViewReader { proxy in
                    ScrollView {
                        if let shown = selection ?? shown {
                            card(shown)
                                .id(Self.topID)
                                .padding(.horizontal, 16)
                                // Clear of the grabber
                                .padding(.top, 20).padding(.bottom, 16)
                        }
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    // Lowered by its grabber while scrolled: back to the header
                    .onChange(of: lowered) { withAnimation(.smooth(duration: 0.35)) { proxy.scrollTo(Self.topID, anchor: .top) } }
                    .onChange(of: selection) { proxy.scrollTo(Self.topID, anchor: .top) }
                }
                .environment(\.headerCloseRoom, true)
                .overlay(alignment: .topTrailing) {
                    // Fixed in the corner like a system sheet's X (it doesn't scroll away)
                    SheetCloseButton { selection = nil }
                        .padding(.top, 30 - SheetCloseButton.reach).padding(.trailing, 26 - SheetCloseButton.reach)
                }
                .toolbar(.hidden, for: .navigationBar)
                .transitDestinations()
            }
            .onAppear { shown = selection }
            .onPreferenceChange(CardHeaderOnlyKey.self) { only in
                guard only != headerOnly else { return }
                headerOnly = only
                if detent != .large || only { set(only ? Self.header : Self.low) }
            }
            .onChange(of: selection) { old, new in
                // Another vehicle or stop: the same sheet, low again
                if let new { shown = new }
                guard old != nil, new != nil, old != new else { return }
                path = NavigationPath()
                set(small)
            }
            // A page opened from a row needs the height; lowering the sheet leaves it
            .onChange(of: path.count) { _, n in if n > 0 { set(.large) } }
            .presentationDetents(headerOnly ? [Self.header] : [Self.low, .large], selection: dragged)
            .presentationDragIndicator(.visible)
            // The sheet's own background (not the scroll view's): it also fills under the home indicator when scrolled to the end
            .presentationBackground(Theme.canvas)
            .presentationBackgroundInteraction(.enabled(upThrough: small))
        }
    }
}

/// How much of the screen the low sheet covers (a map keeps what was tapped above it)
enum MapCardHeight { static let low = 0.42 }

/// The sheet's close button: a round X, glass on iOS 26 like the system's own sheets.
struct SheetCloseButton: View {
    let action: () -> Void
    /// Touch room around the drawn button on every side (place it this much further out)
    static let reach: CGFloat = 10
    var body: some View {
        button
            // A bigger target than the button it draws
            .padding(Self.reach).contentShape(Rectangle()).onTapGesture(perform: action)
    }
    @ViewBuilder private var button: some View {
        if #available(iOS 26, *) {
            Button(action: action) { Image(systemName: "xmark").font(.app(size: 12, weight: .semibold)).frame(width: 16, height: 16) }
                .buttonStyle(.glass).buttonBorderShape(.circle).tint(nil)
                .accessibilityLabel(tr("Close"))
        } else {
            Button(action: action) {
                // What the system's own sheets draw before iOS 26
                Image(systemName: "xmark.circle.fill").font(.app(size: 26)).symbolRenderingMode(.palette)
                    .foregroundStyle(Theme.secondary, Theme.fill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tr("Close"))
        }
    }
}

extension View {
    /// A map that fills a sheet: the X in the corner, and the whole strip along the top (the grabber's and the X's row) closes it
    /// too, as an easy target. Nothing is drawn there: the map shows through.
    func fullMapClose(_ close: @escaping () -> Void) -> some View {
        overlay(alignment: .top) {
            Color.clear.frame(height: 64).frame(maxWidth: .infinity)
                .contentShape(Rectangle()).onTapGesture(perform: close)
                .accessibilityHidden(true)
                .overlay(alignment: .topTrailing) {
                    SheetCloseButton(action: close).padding(.top, 20 - SheetCloseButton.reach).padding(.trailing, 16 - SheetCloseButton.reach)
                }
        }
    }
}

/// A vehicle: its trip's header card, then the rest of the trip page.
struct VehicleCard: View {
    let vehicle: Vehicle
    @State private var model = TripViewModel()
    @State private var modelTrip: String?

    var body: some View {
        VStack(spacing: 16) {
            TripHeader(model: model, tripId: vehicle.tripId, serviceDate: vehicle.serviceDate, mapVehicle: vehicle)
            if let target = tripTarget { TripBody(target: target, model: model, card: true) }
        }
        .preference(key: CardHeaderOnlyKey.self, value: tripTarget == nil)
        .task(id: vehicle.tripId) {
            if modelTrip != vehicle.tripId { model = TripViewModel(); modelTrip = vehicle.tripId }
            guard let target = tripTarget else { return }
            await model.run(target)
        }
    }

    private var tripTarget: TripTarget? {
        guard let tripId = vehicle.tripId, let date = vehicle.serviceDate else { return nil }
        return TripTarget(tripId: tripId, serviceDate: date, route: vehicle.route, headsign: vehicle.headsign)
    }
}

/// A stop or stop group: its header card, then the rest of its page.
struct StopCard: View {
    let stationId: String
    let stopId: String?
    /// Already known (the main map); otherwise loaded here (a trip's map only has the stop's id).
    var station: Station? = nil
    var fallbackName: String? = nil
    /// On a trip's map: when the trip is at this stop
    var time: (at: Date, status: RealtimeStatus)? = nil
    @State private var loaded: Station?
    @State private var timetable = false
    @State private var updated: Date?
    private var shown: Station? { station ?? loaded }
    private var platform: Platform? { shown?.platforms.first { $0.stopId == stopId } }

    var body: some View {
        VStack(spacing: 16) {
            if let platform {
                StopHeader(name: platform.name ?? shown?.name, headsigns: platform.headsigns, routes: platform.routes, recolor: timetable, updated: updated, time: time)
            } else if let shown, stopId == nil {
                StopHeader(name: shown.name, note: tr("\(shown.platforms.filter { !$0.routes.isEmpty }.count) stops in this group"),
                           routes: shown.routes, compact: true, updated: updated, time: time)
            } else {
                StopHeader(name: shown?.name ?? fallbackName, routes: [], time: time)
            }
            // Another stop is another page: "Show more", "Earlier", a chosen time and the timetable don't carry over
            StationDetailView(target: StationTarget(stationId: stationId, from: stopId), embedded: true)
                .id("\(stationId)|\(stopId ?? "")")
        }
        .onPreferenceChange(TimetableShownKey.self) { timetable = $0 }
        .onPreferenceChange(UpdatedKey.self) { updated = $0 }
        .task(id: stationId) {
            guard station == nil else { return }
            loaded = nil
            let m = StationViewModel()
            await m.load(id: stationId)
            loaded = m.station
        }
    }
}
