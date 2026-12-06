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
    /// Edit mode (the bar's Edit button): favourites become separate cards and tiles with a remove badge, can be dragged
    /// into a new order (long press, then drag) and filed in folders. Nothing opens while it is on.
    @State private var editing = false
    @State private var removing: Favorite?
    @State private var folderPrompt: FolderPrompt?
    @State private var folderName = ""

    private enum FolderPrompt: Identifiable {
        case new, rename(FavoriteFolder)
        var id: String { if case .rename(let f) = self { return f.id } else { return "new" } }
    }

    var body: some View {
        TabPage(title: "Home", tab: 0, refresh: {
            // The favourite cards follow the store: ask it for the newest data of their stops
            let stops = Set(store.favorites.flatMap(\.departureStopIds))
            async let fresh: Void = ScheduleStore.shared.fetchFresh(Array(stops))
            await model.loadNearby(radius: settings.nearbyRadius)
            await fresh
        }) {
            VStack(spacing: 24) {
                if store.favorites.isEmpty && store.folders.isEmpty {
                    Text("Tap the star on a line or a stop to pin it here.")
                        .foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                let top = store.favorites.filter { $0.folder == nil }
                let lines = top.filter { $0.kind == .line }
                if !lines.isEmpty {
                    VStack(spacing: 0) {
                        SectionTitle("Lines")
                        tiles(lines)
                    }
                }
                let fromStops = top.filter { $0.kind == .lineStop || $0.kind == .lines }
                if !fromStops.isEmpty {
                    VStack(spacing: 0) { SectionTitle("Lines from stops"); rows(fromStops) }
                }
                let stops = top.filter { $0.kind == .station || $0.kind == .stop }
                if !stops.isEmpty {
                    VStack(spacing: 0) { SectionTitle("Stops"); rows(stops) }
                }
                ForEach(store.folders) { folder($0) }
                if editing {
                    Button { folderName = ""; folderPrompt = .new } label: {
                        Label("New folder", systemImage: "folder.badge.plus").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }
                nearby
            }
            // Favourites added, removed or reordered: sections and line badges move instead of jumping (rows: RowList)
            .animation(.easeInOut(duration: 0.35), value: store.favorites.map { "\($0.id)/\($0.folder ?? "")" })
            .animation(.easeInOut(duration: 0.35), value: store.folders)
            .animation(.easeInOut(duration: 0.25), value: editing)
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if editing {
                    Button("Done") { editing = false }.fontWeight(.semibold)
                } else {
                    Menu {
                        if !store.favorites.isEmpty || !store.folders.isEmpty {
                            Button("Edit", systemImage: "arrow.up.arrow.down") { editing = true }
                        }
                        NavigationLink { SettingsView() } label: { Label("Settings", systemImage: "gearshape") }
                    } label: { Image(systemName: "ellipsis.circle") }
                        .accessibilityLabel("Menu")
                }
            }
        }
        .confirmationDialog(tr("Remove from favourites"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .hidden, presenting: removing) { fav in
            Button(tr("Remove from favourites"), role: .destructive) { store.toggle(fav); removing = nil }
        }
        .alert(folderPromptTitle, isPresented: Binding(get: { folderPrompt != nil }, set: { if !$0 { folderPrompt = nil } })) {
            TextField("Folder name", text: $folderName)
            Button("Cancel", role: .cancel) { folderPrompt = nil }
            Button("Save") {
                let name = folderName.trimmingCharacters(in: .whitespacesAndNewlines)
                if !name.isEmpty {
                    switch folderPrompt {
                    case .new: store.addFolder(name)
                    case .rename(let f): store.renameFolder(f.id, name)
                    case nil: break
                    }
                }
                folderPrompt = nil
            }
        }
        .transitDestinations()
        .task(id: settings.nearbyRadius) { await model.loadNearby(radius: settings.nearbyRadius) }
    }

    private var folderPromptTitle: String {
        if case .rename = folderPrompt { return tr("Rename folder") }
        return tr("New folder")
    }

    // MARK: Groups

    /// A folder: a heading that folds it away (outside edit mode), then its line tiles and its rows.
    @ViewBuilder private func folder(_ f: FavoriteFolder) -> some View {
        let items = store.favorites.filter { $0.folder == f.id }
        let lines = items.filter { $0.kind == .line }
        let others = items.filter { $0.kind != .line }
        let open = editing || !f.collapsed
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "folder").foregroundStyle(Theme.secondary)
                Text(verbatim: f.name).font(.system(size: 20, weight: .bold)).lineLimit(1)
                if !open { Text(verbatim: "\(items.count)").foregroundStyle(Theme.secondary) }
                Spacer(minLength: 8)
                if editing {
                    Menu {
                        Button("Rename", systemImage: "pencil") { folderName = f.name; folderPrompt = .rename(f) }
                        if store.folders.first?.id != f.id {
                            Button("Move up", systemImage: "arrow.up") { store.moveFolder(f.id, by: -1) }
                        }
                        if store.folders.last?.id != f.id {
                            Button("Move down", systemImage: "arrow.down") { store.moveFolder(f.id, by: 1) }
                        }
                        Button("Delete folder", systemImage: "trash", role: .destructive) { store.deleteFolder(f.id) }
                    } label: {
                        Image(systemName: "ellipsis.circle").font(.system(size: 20))
                    }
                    .accessibilityLabel("Edit folder")
                } else {
                    Image(systemName: "chevron.down").foregroundStyle(Theme.secondary)
                        .rotationEffect(.degrees(f.collapsed ? -90 : 0))
                }
            }
            .padding(.horizontal, 4)
            .padding(.bottom, 8)
            .contentShape(Rectangle())
            .onTapGesture { if !editing { store.toggleCollapsed(f.id) } }
            .accessibilityAddTraits(editing ? [] : .isButton)
            if open {
                VStack(spacing: 12) {
                    if !lines.isEmpty { tiles(lines) }
                    if !others.isEmpty { rows(others) }
                    if items.isEmpty {
                        Text("Empty folder. Use the folder button on a favourite to move it here.")
                            .font(.system(size: 13)).foregroundStyle(Theme.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
                    }
                }
            }
        }
    }

    /// Favourite rows: one joined card normally; in edit mode separate, slightly smaller cards with a remove badge.
    @ViewBuilder private func rows(_ items: [Favorite]) -> some View {
        if editing {
            ReorderGroup(items: items, tiles: false) { fav in
                FavoriteCard(fav: fav, link: false)
                    .padding(.top, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(alignment: .topLeading) { removeBadge(fav).offset(x: -16, y: -16) }
                    .overlay(alignment: .topTrailing) { moveMenu(fav).offset(x: 16, y: -16) }
                    .padding(.horizontal, 8)
            }
        } else {
            Card {
                RowList(data: items, id: \.id) { FavoriteCard(fav: $0) }
            }
        }
    }

    /// The Lines tiles; in edit mode a little smaller, each with a remove badge and a folder button.
    @ViewBuilder private func tiles(_ items: [Favorite]) -> some View {
        if editing {
            ReorderGroup(items: items, tiles: true) { f in
                if let r = f.route {
                    RouteTile(line: r.line)
                        .scaleEffect(0.88)
                        .overlay(alignment: .topLeading) { removeBadge(f).offset(x: -14, y: -14) }
                }
            }
        } else {
            TileGrid {
                ForEach(items) { f in
                    if let r = f.route {
                        NavigationLink(value: RouteTarget(line: r.line)) { RouteTile(line: r.line) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    /// Edit-mode corner badge, like the Home Screen's: a small translucent grey circle with a dark glyph, in a 44 pt target.
    private func badge(_ symbol: String) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(Color(white: 0.15))
            .frame(width: 28, height: 28)
            .background(Circle().fill(Color(white: 0.86).opacity(0.92)))
            .shadow(color: .black.opacity(0.12), radius: 2, y: 1)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }

    /// Minus badge: asks before the favourite goes.
    private func removeBadge(_ fav: Favorite) -> some View {
        Button { removing = fav } label: { badge("minus") }
            .buttonStyle(.plain)
            .accessibilityLabel(tr("Remove from favourites"))
    }

    private func moveMenu(_ fav: Favorite) -> some View {
        Menu { moveButtons(fav) } label: { badge("folder") }
            .accessibilityLabel("Move to folder")
    }

    @ViewBuilder private func moveButtons(_ fav: Favorite) -> some View {
        Section("Move to folder") {
            if fav.folder != nil {
                Button("Top level", systemImage: "arrow.up.to.line") { store.setFolder(fav.id, nil) }
            }
            ForEach(store.folders.filter { $0.id != fav.folder }) { f in
                Button { store.setFolder(fav.id, f.id) } label: { Label(f.name, systemImage: "folder") }
            }
            Button("New folder", systemImage: "folder.badge.plus") { folderName = ""; folderPrompt = .new }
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

// MARK: Drag to reorder (edit mode)

/// A group of favourites (rows, or line tiles) in edit mode. Press and hold one, then drag: the item itself lifts and
/// follows the finger, the others make way as it passes them (live), and it settles where it is let go. A finger that
/// moves before the hold completes fails the long press, so the page scrolls; while an item is lifted the page holds still.
private struct ReorderGroup<Item: View>: View {
    let items: [Favorite]
    let tiles: Bool
    @ViewBuilder var item: (Favorite) -> Item

    @State private var space = UUID()
    @State private var frames: [String: CGRect] = [:]
    @State private var draggingId: String?
    /// The lifted item's layout origin when it was lifted, and how far the finger has moved since
    @State private var start: CGPoint = .zero
    @State private var translation: CGSize = .zero

    var body: some View {
        Group {
            if tiles {
                TileGrid { ForEach(items) { cell($0) } }
            } else {
                VStack(spacing: 8) { ForEach(items) { cell($0) } }
            }
        }
        .coordinateSpace(.named(space))
        // One UIKit long press for the whole group, on a layer that never moves while rows do (a recognizer attached to the
        // row itself lost its touch as soon as the row lifted and re-rendered, and never ended: that froze the page)
        .overlay {
            HoldLayer(passThrough: onBadge, began: lift, changed: move, ended: drop)
        }
        // Edit mode left (or the group gone) mid-drag: nothing stays lifted
        .onDisappear { draggingId = nil; translation = .zero }
    }

    private func cell(_ fav: Favorite) -> some View {
        let lifted = draggingId == fav.id
        return item(fav)
            // The lifted item's own measurement includes its offset (a feedback loop that pinned the main thread, the
            // freeze): while lifted its place is tracked in `slot` instead
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(space)) } action: { if draggingId != fav.id { frames[fav.id] = $0 } }
            .offset(x: lifted && tiles ? start.x + translation.width - slot.x : 0,
                    y: lifted ? start.y + translation.height - slot.y : 0)
            .scaleEffect(lifted ? (tiles ? 1.08 : 1.03) : 1)
            .shadow(color: .black.opacity(lifted ? 0.22 : 0), radius: 12, y: 5)
            .zIndex(lifted ? 1 : 0)
            .animation(.easeOut(duration: 0.15), value: lifted)
            // The lifted item follows the finger: its layout place and offset change together at a swap, so neither may
            // animate (an animated place drew it back at its old spot, then slid it over: the "respawn" jump)
            .transaction { if lifted && !settling { $0.animation = nil } }
    }

    /// Touch-down point of the current hold, in the group's space
    @State private var touchStart: CGPoint = .zero
    /// Where the lifted item's place in the layout is now (it moves as neighbours trade places with it)
    @State private var slot: CGPoint = .zero
    /// The finger is up and the item is gliding into its place: this one move may animate
    @State private var settling = false

    private func lift(at p: CGPoint) {
        guard draggingId == nil, let fav = items.first(where: { frames[$0.id]?.contains(p) == true }),
              let frame = frames[fav.id] else { return }
        settling = false; draggingId = fav.id; start = frame.origin; slot = frame.origin; translation = .zero; touchStart = p
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    private func move(to p: CGPoint) {
        guard let id = draggingId, let fav = items.first(where: { $0.id == id }) else { return }
        translation = CGSize(width: p.x - touchStart.x, height: p.y - touchStart.y)
        swapIfPassed(fav)
    }

    /// The corner badges (minus, folder) keep their own taps: the hold layer lets touches there through.
    private func onBadge(_ p: CGPoint) -> Bool {
        frames.values.contains { f in
            let corners = [CGPoint(x: f.minX, y: f.minY), CGPoint(x: f.maxX, y: f.minY)]
            return corners.contains { hypot($0.x - p.x, $0.y - p.y) < 30 }
        }
    }

    /// Finger lifted (or the touch cancelled): settle into the place it now has.
    private func drop() {
        guard let id = draggingId else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        settling = true
        withAnimation(.smooth(duration: 0.25)) { translation = CGSize(width: slot.x - start.x, height: slot.y - start.y) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            if draggingId == id { draggingId = nil; translation = .zero; settling = false }
        }
    }

    /// Rows: the lifted row's centre passed its neighbour's middle. Tiles: its centre is over another tile. They trade places.
    private func swapIfPassed(_ fav: Favorite) {
        guard let i = items.firstIndex(where: { $0.id == fav.id }), let mine = frames[fav.id] else { return }
        let centre = CGPoint(x: start.x + translation.width + mine.width / 2, y: start.y + translation.height + mine.height / 2)
        let target: Favorite?
        if tiles {
            target = items.first { $0.id != fav.id && frames[$0.id]?.contains(centre) == true }
        } else if i + 1 < items.count, let next = frames[items[i + 1].id], centre.y > next.midY {
            target = items[i + 1]
        } else if i > 0, let prev = frames[items[i - 1].id], centre.y < prev.midY {
            target = items[i - 1]
        } else {
            target = nil
        }
        guard let target, let theirs = frames[target.id] else { return }
        let store = FavoritesStore.shared
        guard let from = store.favorites.firstIndex(where: { $0.id == fav.id }),
              let to = store.favorites.firstIndex(where: { $0.id == target.id }) else { return }
        UISelectionFeedbackGenerator().selectionChanged()
        if tiles { slot = theirs.origin }
        else if theirs.minY > slot.y { slot.y += theirs.height + 8 }
        else { slot.y = theirs.minY }
        // Moving down: lands just after the target; up: just before it
        let before = from < to ? (to + 1 < store.favorites.count ? store.favorites[to + 1].id : nil) : target.id
        withAnimation(.easeInOut(duration: 0.2)) { store.move(id: fav.id, before: before) }
    }
}



/// A clear UIKit marker under the group whose long press lives on the page's own UIScrollView (found by walking up from
/// the marker), limited to touches inside the group. A recognizer on a view hosted inside SwiftUI content was hit-tested
/// but never received the touch (SwiftUI's hosting view keeps it), so the scroll view, which always gets the touch, hosts it.
/// UIKit arbitrates it with the scroll view's own pan: a finger that moves before the hold completes fails it and the page
/// scrolls; once it has begun, the pan cannot start. Every way it finishes (ended, cancelled, failed) reports `ended`, and
/// the recognizer is removed with the marker (edit mode left), so nothing can stay stuck.
private struct HoldLayer: UIViewRepresentable {
    let passThrough: (CGPoint) -> Bool
    let began: (CGPoint) -> Void
    let changed: (CGPoint) -> Void
    let ended: () -> Void

    final class Marker: UIView {
        weak var coordinator: Coordinator?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            coordinator?.attach(to: window == nil ? nil : enclosingScrollView())
        }
        private func enclosingScrollView() -> UIScrollView? {
            var v = superview
            while let view = v, !(view is UIScrollView) { v = view.superview }
            return v as? UIScrollView
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var parent: HoldLayer
        weak var marker: Marker?
        private var recognizer: UILongPressGestureRecognizer?
        private var lifted = false
        init(_ parent: HoldLayer) { self.parent = parent }

        func attach(to scrollView: UIScrollView?) {
            if let r = recognizer { r.view?.removeGestureRecognizer(r); recognizer = nil }
            if lifted { lifted = false; parent.ended() }
            guard let scrollView else { return }
            let r = UILongPressGestureRecognizer(target: self, action: #selector(handle(_:)))
            r.minimumPressDuration = 0.25
            r.allowableMovement = 10
            r.delegate = self
            scrollView.addGestureRecognizer(r)
            recognizer = r
        }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            guard let marker else { return false }
            let p = touch.location(in: marker)
            return marker.bounds.contains(p) && !parent.passThrough(p)
        }

        @objc func handle(_ r: UILongPressGestureRecognizer) {
            guard let marker else { return }
            let p = r.location(in: marker)
            switch r.state {
            case .began: lifted = true; parent.began(p)
            case .changed: parent.changed(p)
            case .ended, .cancelled, .failed:
                if lifted { lifted = false; parent.ended() }
            default: break
            }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> Marker {
        let v = Marker()
        v.backgroundColor = .clear
        v.isUserInteractionEnabled = false
        v.coordinator = context.coordinator
        context.coordinator.marker = v
        return v
    }

    func updateUIView(_ v: Marker, context: Context) { context.coordinator.parent = self }

    static func dismantleUIView(_ v: Marker, coordinator: Coordinator) { coordinator.attach(to: nil) }
}
