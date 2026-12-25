//
//  SavedPlaces.swift
//  timetable
//
//  Home and the places you saved, as pills under the planner's form while there is nowhere to go yet (T-94): a tap plans the way there
//  from where you are, a hold changes one, the plus adds another: its address, then its name. Web and Android: SavedPlaces.tsx
//

import Flow
import SwiftUI

/// Whose address is being picked (`place` nil: a new one's, named after); `go`: then plan the way there
struct SavingPlace: Identifiable {
    var place: String?
    var go = true
    var id: String { place ?? "new" }
}
/// A new one's address, or the one being renamed
enum NamingPlace { case new(PlanPlace), rename(SavedPlace) }

struct SavedPlaces: View {
    let model: PlannerViewModel
    @Binding var saving: SavingPlace?
    @Binding var naming: NamingPlace?

    var body: some View {
        HFlow(spacing: 8) {
            if !model.saved.contains(where: \.isHome) {
                Button { saving = SavingPlace(place: SavedPlace.home) } label: { pill(PlaceIcon(symbol: "house"), tr("Set home address")) }.buttonStyle(.plain)
            }
            ForEach(model.saved) { s in
                Button { model.plan(to: s) } label: { pill(PlaceIcon(symbol: s.isHome ? "house" : "mappin"), s.title) }
                    .buttonStyle(.plain)
                    .contentShape(.contextMenuPreview, Capsule())
                    .contextMenu {
                        Button("Change address", image: ImageResource(name: "tab_pin", bundle: .main)) { saving = SavingPlace(place: s.id, go: false) }
                        if !s.isHome { Button("Rename", systemImage: "pencil") { naming = .rename(s) } }
                        Button("Remove", systemImage: "trash", role: .destructive) { model.remove(s.id) }
                    }
            }
            Button { saving = SavingPlace() } label: { pill(Image(systemName: "plus").font(.app(size: 13, weight: .semibold))) }.buttonStyle(.plain).accessibilityLabel("Add a place")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func pill(_ icon: some View, _ text: String? = nil) -> some View {
        HStack(spacing: 6) {
            icon.foregroundStyle(Theme.accent)
            if let text { Text(verbatim: text).font(.app(size: 15, weight: .medium)).lineLimit(1) }
        }
        .foregroundStyle(.primary)
        .padding(.horizontal, 14).frame(height: 36 * TextScale.factor)
        .background(Theme.surface, in: Capsule())
        .contentShape(Capsule())
    }
}

/// The planner's icons: Mynaui's pin and house, as on the web and Android (owner, 2026-12-25), the system's for the rest
struct PlaceIcon: View {
    let symbol: String
    var size: CGFloat = 16
    var body: some View {
        if symbol == "mappin" || symbol == "house" {
            Image(symbol == "house" ? "tab_home" : "tab_pin").renderingMode(.template).resizable().scaledToFit().frame(width: size * TextScale.factor, height: size * TextScale.factor)
        } else { Image(systemName: symbol) }
    }
}

extension View {
    /// The sheet and the question behind the pills. On the page, not on the pills: those are gone as soon as there is somewhere to go
    func savesPlaces(_ model: PlannerViewModel, saving: Binding<SavingPlace?>, naming: Binding<NamingPlace?>) -> some View {
        modifier(SavesPlaces(model: model, saving: saving, naming: naming))
    }
}

private struct SavesPlaces: ViewModifier {
    let model: PlannerViewModel
    @Binding var saving: SavingPlace?
    @Binding var naming: NamingPlace?
    /// A new one's address: its name is asked for once the sheet has gone
    @State private var picked: PlanPlace?
    @State private var name = ""

    private func title(_ s: SavingPlace) -> LocalizedStringKey {
        if s.place == SavedPlace.home { return "place.home" }
        guard let name = model.saved.first(where: { $0.id == s.place })?.name else { return "Add a place" }
        return "\(name)"
    }
    private var question: String {
        switch naming {
        case .new(let p): p.name
        case .rename: tr("Rename")
        case nil: ""
        }
    }

    func body(content: Content) -> some View {
        content
            .sheet(item: $saving) {
                if let p = picked { picked = nil; name = ""; naming = .new(p) }
            } content: { s in
                PlacePicker(title: title(s), recent: model.recent, saving: true) { end in
                    guard case .place(let p) = end else { return }
                    model.remember(p)
                    if let id = s.place {
                        let kept = model.save(id, place: p)
                        if s.go { model.plan(to: kept) }
                    } else { picked = p }
                    saving = nil
                }
            }
            .onChange(of: renaming) { _, s in if let s { name = s.name } }
            .alert(Text(verbatim: question), isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
                TextField("Name of the place", text: $name)
                Button("Cancel", role: .cancel) { naming = nil }
                Button("Save") {
                    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
                    switch naming {
                    // (left empty, a new one is called as its address)
                    case .new(let p): model.plan(to: model.save(nil, name: name.isEmpty ? p.name : name, place: p))
                    case .rename(let s): if !name.isEmpty { model.rename(s.id, name) }
                    case nil: break
                    }
                    naming = nil
                }
            }
    }
    private var renaming: SavedPlace? { if case .rename(let s)? = naming { s } else { nil } }
}
