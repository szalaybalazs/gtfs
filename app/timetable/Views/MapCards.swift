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
    /// A planned journey (on its own map)
    case journey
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
private struct CardTitleSpaceKey: EnvironmentKey { static let defaultValue: Namespace.ID? = nil }
enum CardTitle { static let id = "cardTitle" }
extension EnvironmentValues {
    /// The sheet is pulled up: the card shows its whole page
    var cardExpanded: Bool { get { self[CardExpandedKey.self] } set { self[CardExpandedKey.self] = newValue } }
    /// The page is mounted under a small card but not shown: its once-a-second clocks pause
    var cardPageHidden: Bool { get { self[CardPageHiddenKey.self] } set { self[CardPageHiddenKey.self] = newValue } }
    /// Inside a map card: the button's label and the page's heading share this space
    var cardTitleSpace: Namespace.ID? { get { self[CardTitleSpaceKey.self] } set { self[CardTitleSpaceKey.self] = newValue } }
    var cardExpand: CardExpand { get { self[CardExpandKey.self] } set { self[CardExpandKey.self] = newValue } }
}

/// Parts of a card's page that sit where the button's label passes on its way to the heading (service alerts, the buttons by
/// the heading): they fade in once it has passed, and go at once when the sheet is lowered. Elsewhere they just show.
struct CardReveal: ViewModifier {
    var active = true
    var delay = 0.25
    @Environment(\.cardTitleSpace) private var titleSpace
    @Environment(\.cardExpanded) private var expanded

    func body(content: Content) -> some View {
        let shown = !active || titleSpace == nil || expanded
        content.opacity(shown ? 1 : 0)
            .animation(shown ? .easeOut(duration: 0.25).delay(delay) : .easeIn(duration: 0.1), value: shown)
    }
}

extension View {
    /// A page pushed inside the sheet: none of the card's own arrangements apply (its heading would wait for a button's label)
    func notACard() -> some View {
        environment(\.cardTitleSpace, nil).environment(\.cardPageHidden, false).environment(\.cardExpanded, false)
    }
}

/// The stop page under a card shows the timetable (the card's header then uses its colours)
struct TimetableShownKey: PreferenceKey {
    static var defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

/// The card has a page to pull up into
struct CardExpandableKey: PreferenceKey {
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
    @Namespace private var titleSpace
    private var small: PresentationDetent { .height(height) }
    /// The finger holds the sheet clearly above the card (the detent only changes when it is let go)
    @State private var pulled = false
    private var settled: Bool { detent == .large && expandable }
    private var expanded: Bool { expandable && (detent == .large || pulled) }
    /// Above the card: clear of the grabber when small
    private static var top: CGFloat { 20 }
    private static var bottom: CGFloat { 6 }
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
                            .padding(.horizontal, 16)
                            .padding(.top, Self.top)
                            .padding(.bottom, Self.bottom)
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .scrollDisabled(!settled)
                // The page's look from here on up, so a slow pull doesn't show the card with a gap under its button
                .onGeometryChange(for: Bool.self) { [height] in $0.size.height > height + 110 } action: { pulled = $0 }
                // Lowered from full height by any path: back to the top card, sliding with the sheet
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 1 } action: { _, s in scrolled = s }
                // Lowered from full height while scrolled: scrolls back to the top card while the sheet slides down
                // (nothing is hidden or removed on the way, so the content never blinks out mid-slide)
                .onChange(of: detent) { _, d in
                    guard d != .large, scrolled else { return }
                    withAnimation(.smooth(duration: 0.35)) { proxy.scrollTo(Self.topID, anchor: .top) }
                }
                }
                .environment(\.headerBare, !expanded)
                .environment(\.headerCloseRoom, true)
                .overlay(alignment: .topTrailing) {
                    // Fixed in the corner like a system sheet's X (it doesn't scroll away); only when pulled up
                    SheetCloseButton { selection = nil }
                        .padding(.top, 30 - SheetCloseButton.reach).padding(.trailing, 26 - SheetCloseButton.reach)
                        .opacity(expanded ? 1 : 0).allowsHitTesting(expanded).accessibilityHidden(!expanded)
                        .animation(.easeInOut(duration: 0.2), value: expanded)
                }
                .toolbar(.hidden, for: .navigationBar)
                .transitDestinations()
            }
            .environment(\.cardExpanded, expanded)
            .environment(\.cardExpand, CardExpand { detent = .large })
            .environment(\.cardTitleSpace, titleSpace)
            .onPreferenceChange(CardHeightKey.self) { h in
                // The header and button only (the page under them never changes it), so pulling up or down doesn't retarget the detent
                let full = h + Self.top + Self.bottom
                guard h > 0, detent != .large, !expanded, selection != nil, abs(full - height) > 0.5 else { return }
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
            // The sheet's own background (not the scroll view's): it also fills under the home indicator when scrolled to the end
            .presentationBackground { (expanded ? Theme.canvas : Theme.surface).animation(.smooth(duration: 0.3), value: expanded) }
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
            // Never removed and never timed: its opacity is a function of how much of it the sheet has uncovered below the
            // button, so it is invisible at the small size and eases in as you pull (and out as you lower), at any speed.
            // A visual effect is evaluated when the geometry changes, not on every state change: no extra view updates.
            .visualEffect { content, proxy in
                // The page's own top is 50 pt below this frame's (it sits over the button's place)
                let revealed = (proxy.bounds(of: .scrollView)?.height ?? .infinity) - (proxy.frame(in: .scrollView).minY + 50)
                return content.opacity(min(1, max(0, (revealed - 40) / 160)))
            }
            // (What sits under the button shows only once pulled up: see CardReveal)
            .allowsHitTesting(expanded).accessibilityHidden(!expanded)
    }
}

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
            Button(action: action) { Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).frame(width: 16, height: 16) }
                .buttonStyle(.glass).buttonBorderShape(.circle).tint(nil)
                .accessibilityLabel(tr("Close"))
        } else {
            Button(action: action) {
                // What the system's own sheets draw before iOS 26
                Image(systemName: "xmark.circle.fill").font(.system(size: 26)).symbolRenderingMode(.palette)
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

/// The small card's full-width button: pulls the sheet up. Pulled up, its background fades and its label moves onto the
/// page's heading of the same name (`SectionTitle(cardTitle:)`), so the button turns into the heading instead of a new one appearing.
struct ExpandButton: View {
    let title: LocalizedStringKey
    let hidden: Bool
    @Environment(\.cardExpand) private var expand
    @Environment(\.cardTitleSpace) private var titleSpace

    var body: some View {
        // inset like the header's content, which has no card surface while the sheet is small
        Button { expand.run() } label: {
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.accent)
                .frame(maxWidth: .infinity, minHeight: 50)
                // Pulled up: shrinks towards its label and fades (transform + opacity only: a blur here cost frames on battery saver)
                .scaleEffect(x: hidden ? 0.35 : 1, y: hidden ? 0.6 : 1, anchor: .leading)
                .opacity(hidden ? 0 : 1)
                .animation(.easeInOut(duration: 0.3), value: hidden)
        }
        .buttonStyle(.plain)
        .allowsHitTesting(!hidden).accessibilityHidden(hidden)
        .overlay { label }
        .padding(.horizontal, 16)
        .zIndex(1)
    }

    /// Drawn at the heading's size, scaled down to the button's 17pt while small
    private var label: some View {
        let text = Text(title).font(.system(size: 20, weight: .bold))
            .foregroundStyle(hidden ? Color(.label) : .white)
            .scaleEffect(hidden ? 1 : 0.85)
            .fixedSize()
            .allowsHitTesting(false)
        return Group {
            if let titleSpace {
                // Follows the heading only while pulled up; small, the unmatched id leaves it centred in the button
                text.matchedGeometryEffect(id: hidden ? CardTitle.id : "\(CardTitle.id).off", in: titleSpace,
                                           properties: .position, anchor: .leading, isSource: false)
            } else {
                text
            }
        }
        .animation(.smooth(duration: 0.35), value: hidden)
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
                if tripTarget != nil { ExpandButton(title: "Stops", hidden: expanded) }
            }
            .cardSmallPart()
            // The page over the hidden button's place, so neither moves the header
            if let target = tripTarget {
                TripBody(target: target, model: model, card: true).cardPage(expanded).padding(.top, -50).zIndex(-1)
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
    @State private var timetable = false
    private var shown: Station? { station ?? loaded }
    private var platform: Platform? { shown?.platforms.first { $0.stopId == stopId } }

    var body: some View {
        VStack(spacing: 12) {
            VStack(spacing: 8) {
            if let platform {
                StopHeader(name: platform.name ?? shown?.name, headsigns: platform.headsigns, routes: platform.routes, recolor: timetable, time: time)
            } else if let shown, stopId == nil {
                StopHeader(name: shown.name, note: tr("\(shown.platforms.filter { !$0.routes.isEmpty }.count) stops in this group"),
                           routes: shown.routes, compact: true, time: time)
            } else {
                StopHeader(name: shown?.name ?? fallbackName, routes: [], time: time)
            }
                ExpandButton(title: "Departures", hidden: expanded)
            }
            .cardSmallPart()
            // Another stop is another page: "Show more", "Earlier", a chosen time and the timetable don't carry over
            StationDetailView(target: StationTarget(stationId: stationId, from: stopId), embedded: true)
                .id("\(stationId)|\(stopId ?? "")")
                .cardPage(expanded).padding(.top, -50).zIndex(-1)
        }
        .onPreferenceChange(TimetableShownKey.self) { timetable = $0 }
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
