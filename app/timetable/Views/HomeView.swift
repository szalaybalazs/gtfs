//
//  HomeView.swift
//  timetable
//
//  Favourites, then the nearby stops (web/src/pages/HomePage.tsx).
//

import SwiftUI
import Flow

struct HomeView: View {
    @Environment(AppSettings.self) private var settings
    @State private var store = FavoritesStore.shared
    @State private var model = StationsViewModel()

    var body: some View {
        TabPage(title: "Home", tab: 0, refresh: {
            // The favourite cards follow the store: ask it for the newest data of their stops
            let stops = Set(store.favorites.flatMap(\.departureStopIds))
            async let fresh: Void = ScheduleStore.shared.fetchFresh(Array(stops))
            await model.loadNearby(radius: settings.nearbyRadius)
            await fresh
        }) {
            VStack(spacing: 24) {
                if store.favorites.isEmpty {
                    Text("Tap the star on a line or a stop to pin it here.")
                        .foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                let lines = store.ofKind(.line)
                if !lines.isEmpty {
                    VStack(spacing: 0) {
                        SectionTitle("Lines")
                        ReorderableTiles(items: lines)
                    }
                }
                let fromStops = store.favorites.filter { $0.kind == .lineStop || $0.kind == .lines }
                if !fromStops.isEmpty {
                    section("Lines from stops", "fromStops", fromStops)
                }
                let stops = store.favorites.filter { $0.kind == .station || $0.kind == .stop }
                if !stops.isEmpty { section("Stops", "stops", stops) }
                nearby
            }
            // Favourites added, removed or reordered: sections and line badges move instead of jumping (rows: RowList)
            .animation(.easeInOut(duration: 0.35), value: store.favorites.map(\.id))
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { SettingsView() } label: { Image(systemName: "gearshape") }
                    .accessibilityLabel("Settings")
            }
        }
        .transitDestinations()
        .task(id: settings.nearbyRadius) { await model.loadNearby(radius: settings.nearbyRadius) }
    }

    private func section(_ title: LocalizedStringKey, _ key: String, _ items: [Favorite]) -> some View {
        VStack(spacing: 0) {
            SectionTitle(title)
            ReorderableCard(items: items)
        }
    }

    private var nearby: some View {
        VStack(spacing: 0) {
            SectionTitle("Nearby stops")
            VStack(spacing: 12) {
                LocationBar(model: model, radius: settings.nearbyRadius)
                if !model.locationAvailable {
                    Text("Tap Use my location to try again.").font(.system(size: 13)).foregroundStyle(Theme.secondary)
                } else if let message = model.nearbyState.errorMessage {
                    ErrorView(message: message) { await model.loadNearby(radius: settings.nearbyRadius) }
                } else if model.nearby.isEmpty {
                    if model.nearbyState.isLoading { Card { SkeletonDepartureRows(count: 3) } }
                    else { Text(tr("No stops within \(settings.nearbyRadius) m.")).foregroundStyle(Theme.secondary) }
                } else {
                    Card { RowList(data: Array(model.nearby.prefix(5)), id: \.station.stationId) { StationRow(station: $0.station, distance: $0.distance) } }
                }
            }
        }
    }
}


/// A section's favourites in a card. Press and hold a row, then drag: the whole row lifts and follows the finger, the others
/// make way as it passes them (live, with a tick for each step), and it settles where it is let go. No mode to switch on.
private struct ReorderableCard: View {
    let items: [Favorite]
    @State private var frames: [String: CGRect] = [:]
    @State private var draggingId: String?
    /// The dragged row's layout top when it was lifted, and how far the finger has moved since
    @State private var startMinY: CGFloat = 0
    @State private var translation: CGFloat = 0
    @State private var removing: Favorite?
    private static let space = "favoriteReorder"

    var body: some View {
        Card {
            RowList(data: items, id: \.id, raised: { $0.id == draggingId }) { fav in
                let dragging = draggingId == fav.id
                // The link stays the same view during a drag: swapping it out would tear down the view the press is on
                FavoriteCard(fav: fav)
                    .background(dragging ? Theme.surface : Color.clear)
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: { frames[fav.id] = $0 }
                    // Follows the finger whatever the layout does underneath (rows moving aside shift its own place too)
                    .offset(y: dragging ? startMinY + translation - (frames[fav.id]?.minY ?? startMinY) : 0)
                    .scaleEffect(dragging ? 1.03 : 1)
                    .shadow(color: .black.opacity(dragging ? 0.2 : 0), radius: 12, y: 4)
                    .animation(.easeOut(duration: 0.15), value: dragging)
                    .gesture(reorder(fav))
            }
        }
        .coordinateSpace(name: Self.space)
        .removeDialog($removing)
    }

    private func reorder(_ fav: Favorite) -> HoldThenDrag {
        HoldThenDrag(space: Self.space, began: {
            guard let frame = frames[fav.id] else { return }
            draggingId = fav.id; startMinY = frame.minY; translation = 0
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }, changed: { t in
            guard draggingId == fav.id else { return }
            translation = t.height
            swapIfPassed(fav)
        }, ended: { moved in
            guard draggingId == fav.id else { return }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            // Held and let go without moving: the way to take it off Home
            if !moved { removing = fav }
            withAnimation(.smooth(duration: 0.25)) { translation = startMinY - (frames[fav.id]?.minY ?? startMinY) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { draggingId = nil; translation = 0 }
        })
    }

    /// The dragged row's centre has passed the middle of its neighbour: they trade places
    private func swapIfPassed(_ fav: Favorite) {
        guard let i = items.firstIndex(where: { $0.id == fav.id }), let mine = frames[fav.id] else { return }
        let centre = startMinY + translation + mine.height / 2
        if i + 1 < items.count, let next = frames[items[i + 1].id], centre > next.midY {
            let after = i + 2 < items.count ? items[i + 2].id : nil
            UISelectionFeedbackGenerator().selectionChanged()
            FavoritesStore.shared.move(id: fav.id, before: after)
        } else if i > 0, let prev = frames[items[i - 1].id], centre < prev.midY {
            UISelectionFeedbackGenerator().selectionChanged()
            FavoritesStore.shared.move(id: fav.id, before: items[i - 1].id)
        }
    }
}


extension View {
    /// "Remove from favourites" for what was pressed and held without being dragged
    fileprivate func removeDialog(_ favorite: Binding<Favorite?>) -> some View {
        confirmationDialog(tr("Remove from favourites"), isPresented: Binding(get: { favorite.wrappedValue != nil }, set: { if !$0 { favorite.wrappedValue = nil } }),
                           titleVisibility: .hidden) {
            Button(tr("Remove from favourites"), role: .destructive) {
                if let f = favorite.wrappedValue { FavoritesStore.shared.toggle(f) }
                favorite.wrappedValue = nil
            }
        }
    }
}

/// The Lines tiles, reordered like the rows: press and hold a tile, drag it over the others, let go to drop it (let go without
/// moving to remove it).
private struct ReorderableTiles: View {
    let items: [Favorite]
    @State private var frames: [String: CGRect] = [:]
    @State private var draggingId: String?
    @State private var start: CGPoint = .zero
    @State private var translation: CGSize = .zero
    @State private var removing: Favorite?
    private static let space = "tileReorder"

    var body: some View {
        TileGrid {
            ForEach(items) { f in
                if let r = f.route {
                    let dragging = draggingId == f.id
                    NavigationLink(value: RouteTarget(line: r.line)) { RouteTile(line: r.line) }
                        .buttonStyle(.plain)
                        .contentShape(Rectangle())
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: { frames[f.id] = $0 }
                        .offset(x: dragging ? start.x + translation.width - (frames[f.id]?.minX ?? start.x) : 0,
                                y: dragging ? start.y + translation.height - (frames[f.id]?.minY ?? start.y) : 0)
                        .scaleEffect(dragging ? 1.08 : 1)
                        .shadow(color: .black.opacity(dragging ? 0.25 : 0), radius: 10, y: 4)
                        .zIndex(dragging ? 1 : 0)
                        .animation(.easeOut(duration: 0.15), value: dragging)
                        .gesture(reorder(f))
                }
            }
        }
        .coordinateSpace(name: Self.space)
        .removeDialog($removing)
    }

    private func reorder(_ fav: Favorite) -> HoldThenDrag {
        HoldThenDrag(space: Self.space, began: {
            guard let frame = frames[fav.id] else { return }
            draggingId = fav.id; start = frame.origin; translation = .zero
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }, changed: { t in
            guard draggingId == fav.id else { return }
            translation = t
            swapIfOver(fav)
        }, ended: { moved in
            guard draggingId == fav.id else { return }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            if !moved { removing = fav }
            let here = frames[fav.id]?.origin ?? start
            withAnimation(.smooth(duration: 0.25)) { translation = CGSize(width: here.x - start.x, height: here.y - start.y) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { draggingId = nil; translation = .zero }
        })
    }

    /// The dragged tile's centre is over another one: it takes that place
    private func swapIfOver(_ fav: Favorite) {
        guard let i = items.firstIndex(where: { $0.id == fav.id }), let mine = frames[fav.id] else { return }
        let centre = CGPoint(x: start.x + translation.width + mine.width / 2, y: start.y + translation.height + mine.height / 2)
        guard let j = items.indices.first(where: { $0 != i && frames[items[$0].id]?.contains(centre) == true }) else { return }
        UISelectionFeedbackGenerator().selectionChanged()
        if j > i {
            FavoritesStore.shared.move(id: fav.id, before: j + 1 < items.count ? items[j + 1].id : nil)
        } else {
            FavoritesStore.shared.move(id: fav.id, before: items[j].id)
        }
    }
}


/// Press and hold, then drag: a UIKit long press (which keeps reporting the finger after it fires), so it takes part in UIKit's
/// own arbitration with the page's scroll view and the links. A finger that moves before the hold completes fails it and the
/// page scrolls; a quick tap fails it and the link opens; once it fires it cancels the link's touch and keeps the scroll view out.
/// (SwiftUI's LongPressGesture.sequenced(before: DragGesture(minimumDistance: 0)) as a high-priority gesture froze Home on iOS 18.)
struct HoldThenDrag: UIGestureRecognizerRepresentable {
    let space: String
    let began: () -> Void
    /// How far the finger is from where the hold fired
    let changed: (CGSize) -> Void
    /// Whether the finger moved noticeably after the hold fired (false: held and let go)
    let ended: (_ moved: Bool) -> Void

    final class Coordinator { var start: CGPoint = .zero; var moved = false }
    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let r = UILongPressGestureRecognizer()
        r.minimumPressDuration = 0.3
        r.allowableMovement = 8
        return r
    }

    func handleUIGestureRecognizerAction(_ recognizer: UILongPressGestureRecognizer, context: Context) {
        let p = context.converter.location(in: .named(space))
        let c = context.coordinator
        switch recognizer.state {
        case .began:
            c.start = p; c.moved = false
            began()
        case .changed:
            let t = CGSize(width: p.x - c.start.x, height: p.y - c.start.y)
            if hypot(t.width, t.height) >= 6 { c.moved = true }
            changed(t)
        case .ended:
            ended(c.moved)
        case .cancelled, .failed:
            ended(true)
        default: break
        }
    }
}
