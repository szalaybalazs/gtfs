//
//  MapCards.swift
//  timetable
//
//  The bottom cards the maps share: a tapped vehicle or stop. Used by the main map and by a trip's map.
//

import SwiftUI

enum MapSelection: Equatable {
    case vehicle(String)
    case station(String, stopId: String?)
}

/// Opens a destination (a trip or a stop) outside the sheet, in the tab's own stack. Nil: push inside the sheet.
typealias CardOpen = ((any Hashable) -> Void)?

/// Namespace shared by the sheet's card and the page it opens, so matching header elements slide between the two.
private struct CardHeaderSpaceKey: EnvironmentKey { static let defaultValue: Namespace.ID? = nil }
extension EnvironmentValues {
    var cardHeaderSpace: Namespace.ID? { get { self[CardHeaderSpaceKey.self] } set { self[CardHeaderSpaceKey.self] = newValue } }
}

extension View {
    /// Marks a header element that the card and the page share: it moves between the two instead of fading out and back in.
    @ViewBuilder func headerMatch(_ id: String, _ space: Namespace.ID?) -> some View {
        if let space { matchedGeometryEffect(id: id, in: space) } else { self }
    }
}

/// The card's contents inside the map sheet: no background of its own (the sheet is the background).
struct CardChrome<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) { content }
            .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A destination value as its concrete type. `CardLayout` hands the button's value over as AnyHashable; a NavigationPath
/// appended with an AnyHashable has no destination registered for it, which shows as a blank page with a yellow triangle.
private func concrete(_ v: any Hashable) -> any Hashable { (AnyHashable(v).base as? any Hashable) ?? v }

private struct TransitOpenKey: EnvironmentKey { static let defaultValue: CardOpen = nil }
extension EnvironmentValues {
    /// Set inside a map sheet: links on pages shown there open the full view in the tab instead of pushing inside the sheet.
    var transitOpen: CardOpen { get { self[TransitOpenKey.self] } set { self[TransitOpenKey.self] = newValue } }
}

/// A stop/trip link on a page: pushes normally; inside a map sheet it opens the full view in the tab (and closes the sheet).
struct TransitLink<Value: Hashable, Label: View>: View {
    let value: Value
    @ViewBuilder let label: Label
    @Environment(\.transitOpen) private var open
    var body: some View {
        if let open { Button { open(value) } label: { label } }
        else { NavigationLink(value: value) { label } }
    }
}

/// A link inside a card: with `open`, it closes the sheet and opens the page in the tab; without, it pushes inside the sheet.
struct CardLink<Value: Hashable, Label: View>: View {
    let value: Value
    let open: CardOpen
    @ViewBuilder let label: Label
    var body: some View {
        if let open {
            Button { open(concrete(value)) } label: { label }.buttonStyle(.plain)
        } else {
            NavigationLink(value: concrete(value)) { label }
        }
    }
}

extension View {
    /// Shows the tapped vehicle or stop in a bottom sheet over the map: the map stays usable behind it at the small size,
    /// and a swipe down closes it. With `open`, the card's links close the sheet and open the page full-screen in the tab;
    /// without it (a trip's map), they push inside the sheet, which then grows.
    func mapCardSheet<Card: View>(selection: Binding<MapSelection?>, open: CardOpen = nil,
                                  @ViewBuilder card: @escaping (MapSelection, CardOpen) -> Card) -> some View {
        modifier(MapCardSheet(selection: selection, open: open, card: card))
    }
}

/// Where the card's main button leads (a trip, a stop). The sheet uses it to open that page when swiped up, and to stay
/// at its small size when there is none (an unassigned vehicle, a card still loading).
private struct CardDestinationKey: PreferenceKey {
    static var defaultValue: AnyHashable? = nil
    static func reduce(value: inout AnyHashable?, nextValue: () -> AnyHashable?) { value = nextValue() ?? value }
}

/// Fixed height of the sheet's header bar, so it keeps its room whether or not a headline has loaded yet
private let mapCardHeaderHeight: CGFloat = 44

/// The card's headline view for the header bar. Equal when the card is the same card (the key), so the bar isn't rebuilt needlessly.
struct CardHeadline: Equatable {
    let key: String
    /// Built for the header bar; `matched` is false while the expanded page shows its own matching header (one source per id)
    let view: (Bool) -> AnyView
    static func == (a: CardHeadline, b: CardHeadline) -> Bool { a.key == b.key }
}

private struct CardHeadlineKey: PreferenceKey {
    static var defaultValue: CardHeadline? = nil
    static func reduce(value: inout CardHeadline?, nextValue: () -> CardHeadline?) { value = nextValue() ?? value }
}

private struct CardHeightKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

// Pulling the sheet up is the same as pressing its button: the page opens (in the tab, or pushed inside a trip's map sheet)
// instead of the sheet growing. A card with nowhere to go can't be pulled up at all.
private struct MapCardSheet<Card: View>: ViewModifier {
    @Binding var selection: MapSelection?
    let open: CardOpen
    let card: (MapSelection, CardOpen) -> Card
    @State private var path = NavigationPath()
    /// The card's own height: the small size fits the card exactly (a fixed number was always too tall or too short).
    @State private var cardHeight: CGFloat = 178
    @State private var detent: PresentationDetent = .height(178)
    @State private var destination: AnyHashable?
    @State private var headline: CardHeadline?
    @Namespace private var headerSpace
    /// Pulled up to the large size with somewhere to go: the page is shown (anything opened from it goes to the full view, see TransitLink)
    private var expanded: Bool { detent == .large && destination != nil }
    /// Space the system grab bar takes above the card (the card does not scroll at the small size, so a drag anywhere moves the sheet).
    private static var chrome: CGFloat { mapCardHeaderHeight }
    private var small: PresentationDetent { .height(cardHeight + Self.chrome) }
    /// A link was tapped: the page opens once the sheet has finished dismissing (a push during the dismissal is dropped).
    /// Opens the page and closes the sheet at the same time (the page is ready under the sheet, not after it has slid away).
    private var openFromSheet: CardOpen {
        guard let open else { return nil }
        return { value in
            open(value)
            selection = nil
        }
    }

    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(get: { selection != nil }, set: { if !$0 { selection = nil } }), onDismiss: {
            // Reset for the next card, then open the page that was tapped
            path = NavigationPath()
            destination = nil
            detent = small
        }) {
            NavigationStack(path: $path) {
                // The card at the small size; pulled up, its page fades in over it (same sheet, no push, no back button) and fades
                // back out when the sheet is pulled down again. The card stays laid out underneath so the small size keeps its height.
                ZStack(alignment: .top) {
                    ScrollView {
                        if let selection {
                            card(selection, openFromSheet)
                                .background(GeometryReader { Color.clear.preference(key: CardHeightKey.self, value: $0.size.height) })
                        }
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .opacity(expanded ? 0 : 1)
                    .allowsHitTesting(!expanded)
                    if expanded, let destination {
                        ExpandedPage(value: destination)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(Color(.systemBackground))
                            .transition(.opacity)
                    }
                }
                // Header bar: line and destination on the left, Close on the right. It never fades, so the page's header slides into it.
                .safeAreaInset(edge: .top, spacing: 0) {
                    HStack(spacing: 8) {
                        // Expanded: the page shows its own name, so the bar's copy is hidden (no doubled title)
                        (headline?.view(!expanded) ?? AnyView(EmptyView())).frame(maxWidth: .infinity, alignment: .leading)
                            .opacity(expanded ? 0 : 1)
                        Button(tr("Close")) { selection = nil }
                            .font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.accent)
                    }
                    .frame(height: mapCardHeaderHeight)
                    .padding(.horizontal, 16)
                }
                .animation(.easeInOut(duration: 0.25), value: expanded)
                .toolbar(.hidden, for: .navigationBar)
                .transitDestinations()
            }
            .environment(\.transitOpen, openFromSheet)
            .environment(\.cardHeaderSpace, headerSpace)
            .onPreferenceChange(CardHeightKey.self) { h in
                guard h > 0 else { return }
                cardHeight = h
                // Only the card's own size counts: a page pushed inside the sheet is measured too, and must not shrink the sheet
                if path.isEmpty { detent = .height(h + Self.chrome) }
            }
            .onChange(of: path.count) { _, n in if n > 0 { detent = .large } } // a link pushed from a small card needs room
            .onPreferenceChange(CardDestinationKey.self) { destination = $0 }
            .onPreferenceChange(CardHeadlineKey.self) { headline = $0 }
            // Nowhere to go: only the small size (nothing to swipe up into)
            .presentationDetents(destination == nil && path.isEmpty ? [small] : [small, .large], selection: $detent)
            .presentationDragIndicator(.visible)
            .presentationBackgroundInteraction(.enabled(upThrough: small))
        }
    }
}

/// The page the card leads to, shown inside the sheet when it is pulled up: no back button, a Close button instead.
private struct ExpandedPage: View {
    let value: AnyHashable

    var body: some View {
        page
            .navigationBarBackButtonHidden(true)
            .toolbar(.hidden, for: .navigationBar)
    }

    @ViewBuilder private var page: some View {
        if let t = value.base as? StationTarget { StationDetailView(target: t) }
        else if let t = value.base as? TripTarget { TripView(target: t) }
        else if let t = value.base as? RouteTarget { RouteDetailsView(id: t.line.routeId, shortName: t.line.shortName, line: t.line) }
        else { EmptyView() }
    }
}

/// The one layout both cards share: title row, info line, status line (height reserved), full-width button.
struct CardLayout<Badge: View, Info: View, Status: View>: View {
    let title: String
    let loading: Bool
    let buttonTitle: String
    let buttonValue: AnyHashable?
    let open: CardOpen
    let close: () -> Void
    /// Without an info line, no space is reserved for it (a stop with no "towards" line).
    var showsInfo: Bool = true
    @ViewBuilder var badge: Badge
    @ViewBuilder var info: Info
    @ViewBuilder var status: Status

    var body: some View {
        cardBody
            .preference(key: CardDestinationKey.self, value: loading ? nil : buttonValue)
            .preference(key: CardHeadlineKey.self, value: CardHeadline(key: "\(loading)|\(title)|\(String(describing: buttonValue))|\(String(describing: badge))", view: headline(_:)))
    }

    @Environment(\.cardHeaderSpace) private var headerSpace

    /// Line badge and destination: shown in the sheet's header bar (above the card), which stays put when the sheet grows.
    private func headline(_ matched: Bool) -> AnyView {
        AnyView(HStack(spacing: 10) {
            badge.headerMatch("badge", matched ? headerSpace : nil)
            Text(loading ? "Placeholder headline" : title).font(.system(size: 17, weight: .semibold)).lineLimit(1)
                .redacted(reason: loading ? .placeholder : [])
                .headerMatch("title", matched ? headerSpace : nil)
        })
    }

    private var cardBody: some View {
        CardChrome {
            if showsInfo { info.frame(minHeight: 20, alignment: .leading) }
            status.frame(minHeight: 20, alignment: .leading)
            // No button (an unassigned vehicle, or a stop without a way in): no space is reserved for one
            if let value = buttonValue {
                CardLink(value: value, open: open) {
                    Text(buttonTitle).font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(Theme.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .padding(.top, 4)
            }
        }
    }
}

/// Route badge, destination, vehicle model and plate, delay.
struct VehicleCard: View {
    let vehicle: Vehicle
    var open: CardOpen = nil
    let close: () -> Void
    @State private var delay: Int?
    @State private var delayKnown = false

    var body: some View {
        CardLayout(title: vehicle.headsign ?? tr("Unknown destination"), loading: false, buttonTitle: tr("Open trip"),
                   buttonValue: tripTarget.map { AnyHashable($0) }, open: open, close: close) {
            if let r = vehicle.route { LineBadge(line: r) }
        } info: {
            let info = [vehicle.model, vehicle.plate].compactMap { $0 }.joined(separator: " · ")
            Text(info.isEmpty ? " " : info).font(.system(size: 15)).foregroundStyle(Theme.secondary)
        } status: {
            let loading = vehicle.tripId != nil && !delayKnown
            HStack(spacing: 10) {
                Group {
                    if let delay, delayKnown {
                        let minutes = Int((Double(abs(delay)) / 60).rounded())
                        Text(minutes == 0 ? tr("On time") : delay > 0 ? tr("\(minutes) min late") : tr("\(minutes) min early"))
                            .foregroundStyle(minutes == 0 ? Theme.live : delay > 0 ? Theme.late : Theme.early)
                    } else if loading {
                        Text("On time").foregroundStyle(Theme.secondary).redacted(reason: .placeholder)
                    }
                }
                .font(.system(size: 15, weight: .semibold))
                Spacer(minLength: 0)
                if let updated = vehicle.updated {
                    RefreshedAge(updated: updated)
                }
            }
        }
        .task(id: vehicle.tripId) {
            delay = nil; delayKnown = false
            guard let tripId = vehicle.tripId, let date = vehicle.serviceDate else { return }
            let m = TripViewModel()
            await m.load(tripId: tripId, serviceDate: date)
            // Delay at the last stop with realtime data that the vehicle has reached
            let now = Date()
            let reached = (m.trip?.stops ?? []).filter { $0.departure <= now || $0.arrival <= now }
            delay = reached.last(where: { $0.realtime }).flatMap { $0.departureDelay ?? $0.arrivalDelay }
            delayKnown = true
        }
    }

    private var tripTarget: TripTarget? {
        guard let tripId = vehicle.tripId, let date = vehicle.serviceDate else { return nil }
        return TripTarget(tripId: tripId, serviceDate: date, route: vehicle.route, headsign: vehicle.headsign)
    }
}

/// A stop's (or group's) next departures.
struct StopCard: View {
    let stationId: String
    let stopId: String?
    /// Already known (the main map); otherwise loaded here (a trip's map only has the stop's id).
    var station: Station? = nil
    var fallbackName: String? = nil
    var open: CardOpen = nil
    let close: () -> Void
    @State private var loaded: Station?
    private var shown: Station? { station ?? loaded }
    private var platform: Platform? { shown?.platforms.first { $0.stopId == stopId } }
    private var lines: [LineRef] { platform?.routes ?? shown?.routes ?? [] }
    private var name: String? { platform?.name ?? shown?.name ?? fallbackName }

    var body: some View {
        CardLayout(title: name ?? "", loading: name == nil, buttonTitle: tr("Departures"),
                   buttonValue: AnyHashable(StationTarget(stationId: stationId, from: stopId)), open: open, close: close,
                   showsInfo: !(platform?.headsigns.isEmpty ?? true)) {
            EmptyView()
        } info: {
            if let p = platform, !p.headsigns.isEmpty {
                Text(tr("towards \(p.headsigns.joined(separator: " / "))")).font(.system(size: 15)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
        } status: {
            // Just the lines that stop here; times are on the departures page
            if shown == nil {
                HStack(spacing: 6) {
                    ForEach(0..<3, id: \.self) { _ in RoundedRectangle(cornerRadius: 6).fill(Theme.secondary.opacity(0.2)).frame(width: 40, height: 22) }
                }
            } else {
                // Up to two rows, the same height as the name and direction above, with the same clean-up as on the map
                StopBadges(routes: lines, alignment: .leading, full: true, rows: platform == nil ? 2 : 1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .task {
            guard station == nil else { return }
            let m = StationViewModel()
            await m.load(id: stationId)
            loaded = m.station
        }
    }
}
