//
//  HomeView.swift
//  timetable
//
//  The favourites of the chosen tab, then the nearby stops (web/src/pages/HomePage.tsx).
//

import SwiftUI
import Flow

struct HomeView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(\.tabSwitch) private var tabSwitch
    @State private var store = FavoritesStore.shared
    @State private var model = StationsViewModel()
    /// Edit mode (the bar's Edit button): the favourites become separate cards with a remove badge, which can be dragged into a
    /// new order (long press, then drag) and moved to another tab, and tabs can be added. Nothing opens while it is on.
    @State private var editing = false
    @State private var removing: Favorite?
    @State private var editingLines: Favorite?
    @State private var tabPrompt: TabPrompt?
    @State private var tabName = ""
    @State private var deletingTab: FavoriteTab?
    /// Counts the alerts' answers: the tabs' dots are read from the cache, and are read again when it changes
    @State private var alertsAnswered = 0

    private enum TabPrompt { case new, rename(FavoriteTab) }

    var body: some View {
        TabPage(title: "Home", tab: 0, refresh: {
            // The favourite cards follow the store: ask it for the newest data of their stops
            let stops = Set(store.shown.flatMap(\.departureStopIds))
            async let fresh: Void = ScheduleStore.shared.fetchFresh(Array(stops))
            if settings.homeNearby { await model.loadNearby(radius: settings.nearbyRadius) }
            await fresh
        }) {
            VStack(spacing: Theme.gap) {
                // With one tab there is nothing to choose from: no row until there are two (or while editing, to add one)
                if store.tabs.count > 1 || editing {
                    HomeTabs(store: store, edit: editing ? tabMenu : nil, add: editing ? { tabName = ""; tabPrompt = .new } : nil, alerted: editing ? [] : alerted)
                }
                // What is wrong now, or from tomorrow, on this tab's lines (T-78); a dot marks the other tabs that have some
                VStack(spacing: 0) {
                    if !editing { AlertsSection(routeIds: store.alertRouteIds(on: store.tab), gapBelow: Theme.gap, within: ServiceAlert.soon, folded: true).id(store.tab) }
                    favourites
                        .id(store.tab)
                        .transition(.opacity)
                }
                if settings.homeNearby { nearby.headedSection() }
            }
            .animation(.easeInOut(duration: 0.2), value: store.tab)
            .animation(.easeInOut(duration: 0.25), value: editing)
        }
        .task(id: store.tabs.flatMap { store.alertRouteIds(on: $0.id) }) {
            let all = Array(Set(store.tabs.flatMap { store.alertRouteIds(on: $0.id) }))
            guard !all.isEmpty else { return }
            await ServiceAlert.follow(routeIds: all, stopIds: []) { if $0 != nil { alertsAnswered += 1 } }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if editing {
                    Button("Done") { editing = false }.fontWeight(.semibold)
                } else {
                    Menu {
                        Button("Edit", systemImage: "arrow.up.arrow.down") { editing = true }
                        NavigationLink { SettingsView() } label: { Label("Settings", systemImage: "gearshape") }
                    } label: { Image(systemName: "ellipsis.circle") }
                        .accessibilityLabel("Menu")
                }
            }
        }
        .confirmationDialog(tr("Remove from favourites"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .hidden, presenting: removing) { fav in
            Button(tr("Remove from favourites"), role: .destructive) { store.remove(fav.id); removing = nil }
        }
        .confirmationDialog(tr("Delete tab"), isPresented: Binding(get: { deletingTab != nil }, set: { if !$0 { deletingTab = nil } }),
                            titleVisibility: .hidden, presenting: deletingTab) { t in
            Button(tr("Delete tab"), role: .destructive) { store.removeTab(t.id); deletingTab = nil }
        } message: { t in
            Text(tr("Its favourites move to the “\(store.tabs.first { $0.id != t.id }?.title ?? "")” tab."))
        }
        .alert(tabPromptTitle, isPresented: Binding(get: { tabPrompt != nil }, set: { if !$0 { tabPrompt = nil } })) {
            TextField("Tab name", text: $tabName)
            Button("Cancel", role: .cancel) { tabPrompt = nil }
            Button("Save") {
                let name = tabName.trimmingCharacters(in: .whitespacesAndNewlines)
                if !name.isEmpty {
                    switch tabPrompt {
                    case .new: store.addTab(name)
                    case .rename(let t): store.renameTab(t.id, name)
                    case nil: break
                    }
                }
                tabPrompt = nil
            }
        }
        .onChange(of: editing) { _, on in store.editing = on }
        .sheet(item: $editingLines) { LinesEditor(id: $0.id, routes: $0.routes ?? []) }
        .transitDestinations()
        .task(id: settings.homeNearby ? settings.nearbyRadius : 0) {
            if settings.homeNearby { await model.loadNearby(radius: settings.nearbyRadius) }
        }
    }

    private var tabPromptTitle: String {
        if case .rename = tabPrompt { return tr("Rename tab") }
        return tr("New tab")
    }

    /// What the chosen tab's chip offers in edit mode.
    private func tabMenu(_ t: FavoriteTab) -> AnyView {
        AnyView(Group {
            Button("Rename", systemImage: "pencil") { tabName = t.title; tabPrompt = .rename(t) }
            if store.tabs.first?.id != t.id { Button("Move left", systemImage: "arrow.left") { store.moveTab(t.id, by: -1) } }
            if store.tabs.last?.id != t.id { Button("Move right", systemImage: "arrow.right") { store.moveTab(t.id, by: 1) } }
            if store.tabs.count > 1 {
                Button("Delete tab", systemImage: "trash", role: .destructive) {
                    if store.shown.isEmpty { store.removeTab(t.id) } else { deletingTab = t }
                }
            }
        })
    }

    // MARK: Favourites

    /// Neighbouring departure cards joined into one; the Lines card on its own.
    private enum Block { case lines(Favorite), rows([Favorite]) }

    private var blocks: [(id: String, block: Block)] {
        var out: [Block] = []
        for f in store.shown {
            if f.kind == .badges { out.append(.lines(f)) }
            else if case .rows(let r) = out.last { out[out.count - 1] = .rows(r + [f]) }
            else { out.append(.rows([f])) }
        }
        // Named by their place around the Lines card (one per tab), so cards keep their views as others come and go
        var before = true
        return out.map { b in
            if case .lines = b { before = false; return ("lines", b) }
            return (before ? "above" : "below", b)
        }
    }

    /// The tabs with an alert on one of their lines
    private var alerted: Set<String> {
        _ = alertsAnswered
        return Set(store.tabs.map(\.id).filter { tab in
            let lines = store.alertRouteIds(on: tab)
            return !lines.isEmpty && AlertsCache.shared.known(routeIds: lines, stopIds: [])?.contains { $0.startsWithin(ServiceAlert.soon) } == true
        })
    }

    @ViewBuilder private var favourites: some View {
        let shown = store.shown
        if shown.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(store.favorites.isEmpty ? tr("Tap the star on a line or a stop to pin it here.")
                     : tr("Nothing on this tab yet. The star on a line or a stop adds it here."))
                    .foregroundStyle(Theme.secondary)
                // Nothing saved at all: the way to the lines (the Routes tab), as on the web
                if store.favorites.isEmpty, !editing {
                    Button { tabSwitch.to(2) } label: { Text("Browse lines").fontWeight(.medium).foregroundStyle(Theme.accent) }
                        .buttonStyle(.plain)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        } else if editing {
            ReorderList(items: shown, hasMenu: store.tabs.count > 1, moved: { store.move(id: $0, before: $1) }) { editCard($0) }
        } else {
            VStack(spacing: Theme.gap) {
                ForEach(blocks, id: \.id) { item in
                    switch item.block {
                    case .lines(let f):
                        Card { FavoriteCard(fav: f) }
                    case .rows(let items):
                        Card { RowList(data: items, id: \.id) { FavoriteCard(fav: $0) } }
                    }
                }
            }
        }
    }

    /// A favourite in edit mode: a separate, slightly smaller card with a remove badge, and one to move it when there are tabs.
    private func editCard(_ fav: Favorite) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            FavoriteCard(fav: fav, link: false)
            if fav.kind == .badges {
                Button { editingLines = fav } label: {
                    Label("Edit lines", systemImage: "slider.horizontal.3").font(.app(size: 15, weight: .medium))
                        .foregroundStyle(Theme.accent)
                        .padding(.horizontal, 16).padding(.top, 2).padding(.bottom, 14)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.top, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(alignment: .topLeading) {
            Button { removing = fav } label: { badge("minus") }
                .buttonStyle(.plain)
                .accessibilityLabel(tr("Remove from favourites"))
                .offset(x: -16, y: -16)
        }
        .overlay(alignment: .topTrailing) {
            if store.tabs.count > 1 {
                Menu {
                    Section("Move to tab") {
                        ForEach(store.tabs.filter { $0.id != store.tab }) { t in
                            Button(t.title) { store.moveToTab(fav.id, t.id) }
                        }
                    }
                } label: { badge("arrow.right") }
                    .accessibilityLabel("Move to tab")
                    .offset(x: 16, y: -16)
            }
        }
        .padding(.horizontal, 8)
    }

    /// Edit-mode corner badge, like the Home Screen's: a small translucent grey circle with a dark glyph, in a 44 pt target.
    private func badge(_ symbol: String) -> some View {
        Image(systemName: symbol)
            .font(.app(size: 13, weight: .bold))
            .foregroundStyle(Color(white: 0.15))
            .frame(width: 28, height: 28)
            .background(Circle().fill(Color(white: 0.86).opacity(0.92)))
            .shadow(color: .black.opacity(0.12), radius: 2, y: 1)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }

    private var nearby: some View {
        VStack(spacing: 0) {
            SectionTitle(title: "Nearby stops") {
                // The whole list is the Stops tab
                Button { tabSwitch.to(1) } label: { Text("See all").font(.app(size: 15, weight: .medium)).foregroundStyle(Theme.accent) }
                    .buttonStyle(.plain)
            }
            VStack(spacing: Theme.gap) {
                LocationBar(model: model, radius: settings.nearbyRadius)
                if !model.locationAvailable {
                    // The row above says it all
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

/// Home's tabs as a row of chips. `edit` (edit mode) makes the chosen one a menu, `add` puts a "New tab" chip at the end.
struct HomeTabs: View {
    let store: FavoritesStore
    var edit: ((FavoriteTab) -> AnyView)?
    var add: (() -> Void)?
    /// Tabs to mark with a dot: an alert on one of their lines
    var alerted: Set<String> = []

    private static let spacing: CGFloat = 8
    @State private var space = UUID()
    @State private var frames: [String: CGRect] = [:]
    @State private var drag: Drag?

    /// The lifted tab, as in `ReorderList` but sideways: its place follows from the finger and the other tabs' widths alone
    private struct Drag {
        let id: String
        let touch: CGFloat, left: CGFloat
        let others: [String]
        let slots: [CGFloat]
        var index: Int
        var x: CGFloat
        var settling = false
    }

    private var order: [FavoriteTab] {
        guard let drag, let lifted = store.tabs.first(where: { $0.id == drag.id }) else { return store.tabs }
        var list = store.tabs.filter { $0.id != drag.id }
        list.insert(lifted, at: min(drag.index, list.count))
        return list
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Self.spacing) {
                HStack(spacing: Self.spacing) { ForEach(order) { cell($0) } }
                    .coordinateSpace(.named(space))
                    .overlay {
                        if edit != nil, store.tabs.count > 1 {
                            HoldLayer(horizontal: true, passThrough: onMenu, began: lift, changed: move, ended: drop)
                        }
                    }
                    // The lifted tab passes over "New tab", not under it
                    .zIndex(1)
                if let add {
                    Button(action: add) { chip(tr("New tab"), on: false, symbol: "plus") }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            // Room for the lifted tab's shadow
            .padding(.vertical, 10)
        }
        .padding(.vertical, -10)
        .padding(.horizontal, -16)
        .sensoryFeedback(.selection, trigger: store.tab)
        .onChange(of: edit == nil) { drag = nil }
        .onDisappear { drag = nil }
    }

    private func cell(_ t: FavoriteTab) -> some View {
        let lifted = drag?.id == t.id
        return tab(t)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(space)) } action: { if drag == nil { frames[t.id] = $0 } }
            .offset(x: lifted ? drag!.x - drag!.slots[drag!.index] : 0)
            .scaleEffect(lifted ? 1.06 : 1)
            .shadow(color: .black.opacity(lifted ? 0.22 : 0), radius: 8, y: 3)
            .zIndex(lifted ? 1 : 0)
            .animation(.easeOut(duration: 0.15), value: lifted)
            .transaction { if lifted && drag?.settling != true { $0.animation = nil } }
    }

    @ViewBuilder private func tab(_ t: FavoriteTab) -> some View {
        let on = t.id == store.tab
        if on, let edit {
            // Only the dots open the menu: over the whole tab it would open before a hold could lift it
            chip(t.title, on: true, symbol: "ellipsis")
                .overlay(alignment: .trailing) {
                    Menu { edit(t) } label: { Color.clear.frame(width: Self.menuWidth, height: 36).contentShape(Rectangle()) }
                        .accessibilityLabel("Tab options")
                }
        } else if edit != nil {
            // Not a Button: it keeps the touch, so a hold never lifted the tab
            chip(t.title, on: on)
                .onTapGesture { store.selectTab(t.id) }
                .accessibilityAddTraits(.isButton)
        } else {
            Button { store.selectTab(t.id) } label: { chip(t.title, on: on, dot: alerted.contains(t.id)) }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
        }
    }

    private static let menuWidth: CGFloat = 40

    /// The selected tab's dots keep their own taps
    private func onMenu(_ p: CGPoint) -> Bool {
        guard let f = frames[store.tab] else { return false }
        return f.contains(p) && p.x > f.maxX - Self.menuWidth
    }

    private func lift(at p: CGPoint) {
        guard drag == nil, let i = store.tabs.firstIndex(where: { frames[$0.id]?.contains(p) == true }), let frame = frames[store.tabs[i].id] else { return }
        let id = store.tabs[i].id, others = store.tabs.map(\.id).filter { $0 != id }
        var slots: [CGFloat] = [0]
        for other in others { slots.append(slots.last! + (frames[other]?.width ?? 0) + Self.spacing) }
        drag = Drag(id: id, touch: p.x, left: frame.minX, others: others, slots: slots, index: i, x: frame.minX)
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    private func move(to p: CGPoint) {
        guard var d = drag, !d.settling else { return }
        d.x = d.left + p.x - d.touch
        let nearest = d.slots.indices.min { abs(d.slots[$0] - d.x) < abs(d.slots[$1] - d.x) } ?? d.index
        // Clearly nearer, so a finger resting on the border doesn't flip it
        if nearest != d.index, abs(d.slots[nearest] - d.x) + 8 < abs(d.slots[d.index] - d.x) {
            d.index = nearest
            UISelectionFeedbackGenerator().selectionChanged()
            withAnimation(.easeInOut(duration: 0.2)) { drag = d }
        } else {
            drag = d
        }
    }

    private func drop() {
        guard let d = drag, !d.settling else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        drag?.settling = true
        withAnimation(.smooth(duration: 0.25)) { drag?.x = d.slots[d.index] }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            guard drag?.id == d.id else { return }
            if store.tabs.map(\.id) != order.map(\.id) { store.moveTab(d.id, before: d.index < d.others.count ? d.others[d.index] : nil) }
            drag = nil
        }
    }

    private func chip(_ title: String, on: Bool, symbol: String? = nil, dot: Bool = false) -> some View {
        HStack(spacing: 6) {
            Text(verbatim: title).lineLimit(1)
            if dot { Circle().fill(Color(red: 1, green: 0.76, blue: 0.1)).frame(width: 8, height: 8).accessibilityLabel(Text("Service changes")) }
            if let symbol { Image(systemName: symbol).font(.app(size: 13, weight: .semibold)) }
        }
        .font(.app(size: 15, weight: .medium))
        .foregroundStyle(on ? Color.white : Color.primary)
        .padding(.horizontal, 14).frame(height: 36 * TextScale.factor)
        .background(on ? Theme.accent : Theme.surface, in: Capsule())
        .contentShape(Capsule())
    }
}

/// The lines of a Lines card: drag by the handles, delete with the minus.
private struct LinesEditor: View {
    let id: String
    @State var routes: [FavRoute]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(routes, id: \.routeId) { LineBadge(line: $0.line) }
                    .onMove { routes.move(fromOffsets: $0, toOffset: $1); save() }
                    .onDelete { routes.remove(atOffsets: $0); save(); if routes.isEmpty { dismiss() } }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Edit lines")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() { FavoritesStore.shared.setLines(id, routes) }
}

// MARK: Drag to reorder (edit mode)

/// The favourites in edit mode. Press and hold one, then drag: the card itself lifts and follows the finger, the others make
/// way as it passes them, and it settles where it is let go (saved then, not on the way). A finger that moves before the hold
/// completes fails the long press, so the page scrolls; while a card is lifted the page only scrolls at its top and bottom edge.
private struct ReorderList<Item: View>: View {
    let items: [Favorite]
    /// The cards have a badge in the right corner too
    let hasMenu: Bool
    let moved: (_ id: String, _ before: String?) -> Void
    @ViewBuilder var item: (Favorite) -> Item

    private static var spacing: CGFloat { 8 }
    @State private var space = UUID()
    @State private var frames: [String: CGRect] = [:]
    @State private var drag: Drag?

    /// The lifted card. Its place follows from the finger and the other cards' heights alone, not from where they are drawn at
    /// the moment: reading those while they moved made two cards swap back and forth under the finger.
    private struct Drag {
        let id: String
        /// Where the finger and the card's top were when it was lifted
        let touch: CGFloat, top: CGFloat
        /// The other cards in order, with the place each one's top has when the lifted card sits before it (one more: the end)
        let others: [String]
        let slots: [CGFloat]
        var index: Int
        /// The lifted card's top now
        var y: CGFloat
        /// The finger is up and the card is gliding into its place: this one move may animate
        var settling = false
    }

    private var order: [Favorite] {
        guard let drag, let lifted = items.first(where: { $0.id == drag.id }) else { return items }
        var list = items.filter { $0.id != drag.id }
        list.insert(lifted, at: min(drag.index, list.count))
        return list
    }

    var body: some View {
        VStack(spacing: Self.spacing) { ForEach(order) { cell($0) } }
            .coordinateSpace(.named(space))
            // One UIKit long press for the whole list, on a layer that never moves while cards do (a recognizer attached to the
            // card itself lost its touch as soon as the card lifted and re-rendered, and never ended: that froze the page)
            .overlay { HoldLayer(passThrough: onBadge, began: lift, changed: move, ended: drop) }
            // Edit mode left (or the list gone) mid-drag: nothing stays lifted
            .onDisappear { drag = nil }
    }

    private func cell(_ fav: Favorite) -> some View {
        let lifted = drag?.id == fav.id
        return item(fav)
            // The lifted card's own measurement includes its offset (a feedback loop that pinned the main thread)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(space)) } action: { if drag == nil { frames[fav.id] = $0 } }
            .offset(y: lifted ? drag!.y - drag!.slots[drag!.index] : 0)
            .scaleEffect(lifted ? 1.03 : 1)
            .shadow(color: .black.opacity(lifted ? 0.22 : 0), radius: 12, y: 5)
            .zIndex(lifted ? 1 : 0)
            .animation(.easeOut(duration: 0.15), value: lifted)
            // The lifted card follows the finger: its layout place and offset change together at a swap, so neither may
            // animate (an animated place drew it back at its old spot, then slid it over: the "respawn" jump)
            .transaction { if lifted && drag?.settling != true { $0.animation = nil } }
    }

    private func lift(at p: CGPoint) {
        guard drag == nil, let i = items.firstIndex(where: { frames[$0.id]?.contains(p) == true }), let frame = frames[items[i].id] else { return }
        let others = items.map(\.id).filter { $0 != items[i].id }
        var slots: [CGFloat] = [0]
        for id in others { slots.append(slots.last! + (frames[id]?.height ?? 0) + Self.spacing) }
        drag = Drag(id: items[i].id, touch: p.y, top: frame.minY, others: others, slots: slots, index: i, y: frame.minY)
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    private func move(to p: CGPoint) {
        guard var d = drag, !d.settling else { return }
        d.y = d.top + p.y - d.touch
        let nearest = d.slots.indices.min { abs(d.slots[$0] - d.y) < abs(d.slots[$1] - d.y) } ?? d.index
        // Clearly nearer, so a finger resting on the border doesn't flip it
        if nearest != d.index, abs(d.slots[nearest] - d.y) + 12 < abs(d.slots[d.index] - d.y) {
            d.index = nearest
            UISelectionFeedbackGenerator().selectionChanged()
            withAnimation(.easeInOut(duration: 0.2)) { drag = d }
        } else {
            drag = d
        }
    }

    /// The corner badges keep their own taps: the hold layer lets touches there through.
    private func onBadge(_ p: CGPoint) -> Bool {
        frames.values.contains { f in
            hypot(f.minX + 8 - p.x, f.minY - p.y) < 30 || (hasMenu && hypot(f.maxX - 8 - p.x, f.minY - p.y) < 30)
        }
    }

    /// Finger lifted (or the touch cancelled): settle into the place it now has.
    private func drop() {
        guard let d = drag, !d.settling else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        drag?.settling = true
        withAnimation(.smooth(duration: 0.25)) { drag?.y = d.slots[d.index] }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            guard drag?.id == d.id else { return }
            if items.map(\.id) != order.map(\.id) { moved(d.id, d.index < d.others.count ? d.others[d.index] : nil) }
            drag = nil
        }
    }
}

/// A clear UIKit marker under the group whose long press lives on the page's own UIScrollView (found by walking up from
/// the marker), limited to touches inside the group. A recognizer on a view hosted inside SwiftUI content was hit-tested
/// but never received the touch (SwiftUI's hosting view keeps it), so the scroll view, which always gets the touch, hosts it.
/// UIKit arbitrates it with the scroll view's own pan: a finger that moves before the hold completes fails it and the page
/// scrolls; once it has begun, the pan cannot start. Every way it finishes (ended, cancelled, failed) reports `ended`, and
/// the recognizer is removed with the marker (edit mode left), so nothing can stay stuck.
private struct HoldLayer: UIViewRepresentable {
    /// Inside a row that scrolls sideways: the edges that scroll are its left and right
    var horizontal = false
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
        /// Runs while a card is lifted: near the top or bottom edge the page scrolls under the finger
        private var edgeScroll: CADisplayLink?
        init(_ parent: HoldLayer) { self.parent = parent }

        func attach(to scrollView: UIScrollView?) {
            if let r = recognizer { r.view?.removeGestureRecognizer(r); recognizer = nil }
            if lifted { finish() }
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
            case .began:
                lifted = true
                parent.began(p)
                edgeScroll = CADisplayLink(target: self, selector: #selector(scrollAtEdge))
                edgeScroll?.add(to: .main, forMode: .common)
            case .changed: parent.changed(p)
            case .ended, .cancelled, .failed:
                if lifted { finish() }
            default: break
            }
        }

        private func finish() {
            lifted = false
            edgeScroll?.invalidate()
            edgeScroll = nil
            parent.ended()
        }

        @objc private func scrollAtEdge() {
            guard let r = recognizer, let marker, let page = r.view as? UIScrollView else { return }
            let inset = page.adjustedContentInset
            if parent.horizontal {
                let band: CGFloat = 40, x = r.location(in: page).x - page.contentOffset.x
                let speed = x < band ? max(-1, (x - band) / band) : x > page.bounds.width - band ? min(1, (x - page.bounds.width + band) / band) : 0
                let lowest = -inset.left, highest = max(lowest, page.contentSize.width - page.bounds.width + inset.right)
                let to = min(max(page.contentOffset.x + speed * 6, lowest), highest)
                guard speed != 0, to != page.contentOffset.x else { return }
                page.contentOffset.x = to
                parent.changed(r.location(in: marker))
                return
            }
            let band: CGFloat = 70
            let y = r.location(in: page).y - page.contentOffset.y
            let top = inset.top + band, bottom = page.bounds.height - inset.bottom - band
            let speed = y < top ? max(-1, (y - top) / band) : y > bottom ? min(1, (y - bottom) / band) : 0
            guard speed != 0 else { return }
            let lowest = -inset.top, highest = max(lowest, page.contentSize.height - page.bounds.height + inset.bottom)
            let to = min(max(page.contentOffset.y + speed * 10, lowest), highest)
            guard to != page.contentOffset.y else { return }
            page.contentOffset.y = to
            parent.changed(r.location(in: marker))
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
