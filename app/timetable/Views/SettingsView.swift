//
//  SettingsView.swift
//  timetable
//

import SwiftUI
import UIKit

struct SettingsView: View {
    @Environment(AppSettings.self) private var settings
    @State private var favorites = FavoritesStore.shared
    @State private var message: String?
    @State private var offline: (bytes: Int, builtAt: Foundation.Date?)?
    @State private var offlineBusy = false
    @State private var clearing = false

    var body: some View {
        @Bindable var settings = settings
        Form {
            Section {
                ForEach(Marker.allCases) { marker in
                    Toggle(isOn: Binding(get: { settings.shows(marker) }, set: { settings.setShown(marker, $0) })) {
                        Label(marker.title, systemImage: marker.symbol)
                    }
                }
            } header: {
                Text("Markers")
            } footer: {
                Text("Choose which markers show on departures and lines.")
            }
            Section("Appearance") {
                Picker("Appearance", selection: $settings.appearance) {
                    ForEach(AppAppearance.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.menu)
            }
            Section("Language") {
                Picker("Language", selection: $settings.language) {
                    ForEach(AppLanguage.allCases) { Text($0.title).tag($0) }
                }
            }
            Section {
                Toggle("Short stop names", isOn: $settings.shortNames)
            } footer: {
                Text("Leave off landmarks added to a stop's name, inside sentences: \"Szent Gellért tér\" for \"Szent Gellért tér - Műegyetem\". Lists and the map keep the full name.")
            }
            Section {
                Toggle("Animate changing numbers", isOn: $settings.animateNumbers)
            } footer: {
                Text("Countdowns and \"Updated\" ages roll their digits when they change. Turn off for a plain swap.")
            }
            Section("Nearby stops") {
                Toggle("Nearby stops on Home", isOn: $settings.homeNearby)
                Picker("Radius", selection: $settings.nearbyRadius) {
                    ForEach(AppSettings.radii, id: \.self) { Text("\($0) m").tag($0) }
                }
            }
            // Only with tabs to switch between
            if favorites.tabs.count > 1 {
                Section {
                    Toggle("Switch Home tabs by place", isOn: $settings.tabByPlace)
                } footer: {
                    Text("Home opens on the tab with the saved stop nearest to you, if one is within 1 km. Your location is only read while the app is open.")
                }
            }
            Section("Departures") {
                Picker("Stop group view", selection: $settings.departuresView) {
                    ForEach(DeparturesView.allCases) { Text($0.title).tag($0) }
                }
            }
            Section {
                NavigationLink("Service alerts") { AlertsListView() }
            }
            Section {
                // How many there are, and a way to drop them all (asked first)
                LabeledContent {
                    // Borderless: only the word is the button, not the whole row
                    Button("Clear", role: .destructive) { clearing = true }
                        .buttonStyle(.borderless)
                        .disabled(favorites.favorites.isEmpty)
                } label: {
                    Text(tr("\(favorites.favorites.count) favourites"))
                }
                .confirmationDialog(Text(verbatim: "\(tr("Clear")): \(tr("\(favorites.favorites.count) favourites"))"), isPresented: $clearing, titleVisibility: .visible) {
                    Button("Clear", role: .destructive) { favorites.clear() }
                }
                Button("Copy as JSON") {
                    UIPasteboard.general.string = favorites.exportJSON()
                    message = tr("Copied \(favorites.favorites.count) favourites.")
                }
                Button("Paste JSON") {
                    if let text = UIPasteboard.general.string, let added = favorites.importJSON(text) {
                        message = added == 0 ? tr("Nothing new: those favourites are already here.") : tr("Added \(added) favourites.")
                    } else {
                        message = tr("The clipboard doesn't hold favourites JSON.")
                    }
                }
            } header: {
                Text("Favourites")
            } footer: {
                Text("Same format as the web app: copy there, paste here (or the other way round). Existing favourites are kept.")
            }
            Section {
                // The offline schedule on this device: its size and when the server built it (no per-operator choice: the packs mix them)
                LabeledContent {
                    if let offline, offline.bytes > 0 {
                        Text(tr("\(ByteCountFormatter.string(fromByteCount: Int64(offline.bytes), countStyle: .file)) stored"))
                    } else {
                        Text(offlineBusy ? tr("Downloading…") : tr("Not downloaded yet"))
                    }
                } label: {
                    Text("Offline timetable")
                    if let date = offline?.builtAt {
                        Text(tr("Updated \(date.formatted(.dateTime.locale(L10n.locale).year().month(.abbreviated).day().hour().minute()))"))
                    }
                }
                Button(offlineBusy ? tr("Downloading…") : tr("Delete and re-download")) {
                    offlineBusy = true
                    Task {
                        await ScheduleStore.shared.reset()
                        offline = await ScheduleStore.shared.storageInfo()
                        offlineBusy = false
                    }
                }
                .disabled(offlineBusy)
            } header: {
                Text("Offline timetable")
            } footer: {
                Text("Departures are worked out on this device, so they show at once. Updated automatically when the timetable changes.")
            }
            .task { offline = await ScheduleStore.shared.storageInfo() }
            Section {
                DisclosureGroup("Mynaui icons") {
                    Text("Tab bar icons: Mynaui Icons, MIT License, Copyright (c) Praveen Juge.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the \"Software\"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.")
                        .font(.app(size: 12)).foregroundStyle(Theme.secondary)
                }
            } header: {
                Text("Acknowledgements")
            }
            // Left for the developer: what the rolling numbers cost on this phone
            Section { NavigationLink { NumberTestView() } label: { Text(verbatim: "Number test") } }
        }
        .alert(message ?? "", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK", role: .cancel) {}
        }
                .navigationTitle("Settings")
    }
}
