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
    @State private var dragging: String?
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
            if !store.favorites.isEmpty || !store.folders.isEmpty || editing {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(editing ? "Done" : "Edit") { editing.toggle(); dragging = nil }
                        .fontWeight(editing ? .semibold : .regular)
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { SettingsView() } label: { Image(systemName: "gearshape") }
                    .accessibilityLabel("Settings")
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
            VStack(spacing: 8) {
                ForEach(items) { fav in
                    FavoriteCard(fav: fav, link: false)
                        .padding(.trailing, 28)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .contentShape(.dragPreview, RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(alignment: .trailing) { moveMenu(fav).padding(.trailing, 8) }
                        .overlay(alignment: .topLeading) { removeBadge(fav).offset(x: -6, y: -6) }
                        .padding(.horizontal, 8)
                        .reorderable(fav, dragging: $dragging)
                        .transition(.opacity)
                }
            }
        } else {
            Card {
                RowList(data: items, id: \.id) { FavoriteCard(fav: $0) }
            }
        }
    }

    /// The Lines tiles; in edit mode a little smaller, each with a remove badge and the folder menu on a long press.
    private func tiles(_ items: [Favorite]) -> some View {
        TileGrid {
            ForEach(items) { f in
                if let r = f.route {
                    if editing {
                        RouteTile(line: r.line)
                            .scaleEffect(0.88)
                            .contentShape(.dragPreview, RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(alignment: .topLeading) { removeBadge(f) }
                            .reorderable(f, dragging: $dragging)
                            .contextMenu { moveButtons(f) }
                    } else {
                        NavigationLink(value: RouteTarget(line: r.line)) { RouteTile(line: r.line) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func removeBadge(_ fav: Favorite) -> some View {
        Button { removing = fav } label: {
            Image(systemName: "xmark.circle.fill")
                .symbolRenderingMode(.palette)
                .foregroundStyle(.white, Color(.systemGray))
                .font(.system(size: 22))
                .background(Circle().fill(Theme.canvas).padding(2))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tr("Remove from favourites"))
    }

    private func moveMenu(_ fav: Favorite) -> some View {
        Menu { moveButtons(fav) } label: {
            Image(systemName: "folder").font(.system(size: 17)).foregroundStyle(Theme.secondary)
                .frame(width: 32, height: 44).contentShape(Rectangle())
        }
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

extension View {
    /// Long press lifts it (system drag and drop, so the page still scrolls and nothing else waits on the touch); passing
    /// over another favourite of the same shape (row or tile) takes that one's place and folder, live.
    fileprivate func reorderable(_ fav: Favorite, dragging: Binding<String?>) -> some View {
        onDrag {
            dragging.wrappedValue = fav.id
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            return NSItemProvider(object: fav.id as NSString)
        }
        .onDrop(of: [.text], delegate: ReorderDrop(target: fav, dragging: dragging))
    }
}

private struct ReorderDrop: DropDelegate {
    let target: Favorite
    @Binding var dragging: String?

    @MainActor func dropEntered(info: DropInfo) {
        let store = FavoritesStore.shared
        guard let id = dragging, id != target.id,
              let from = store.favorites.firstIndex(where: { $0.id == id }),
              let to = store.favorites.firstIndex(where: { $0.id == target.id }),
              (store.favorites[from].kind == .line) == (target.kind == .line) else { return }
        UISelectionFeedbackGenerator().selectionChanged()
        // Moving down: lands after the target; up: before it
        let before = from < to ? (to + 1 < store.favorites.count ? store.favorites[to + 1].id : nil) : target.id
        withAnimation(.easeInOut(duration: 0.25)) { store.move(id: id, into: target.folder, before: before) }
    }

    func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }

    func performDrop(info: DropInfo) -> Bool {
        dragging = nil
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        return true
    }
}
