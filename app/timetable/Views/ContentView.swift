//
//  ContentView.swift
//  timetable
//
//  Created by Balázs Szalay on 2025. 02. 08..
//

import SwiftUI

struct ContentView: View {
    @State private var paths = Array(repeating: NavigationPath(), count: 5)
    @State private var tab = 0
    @State private var reselect = TabReselect()
    @State private var settings = AppSettings.shared

    /// Tapping the current tab again pops to its first screen; already there, it scrolls to the top.
    private var selection: Binding<Int> {
        Binding(get: { tab }, set: { new in
            if new == tab {
                if !paths[new].isEmpty { withAnimation { paths[new] = NavigationPath() } }
                else { reselect = TabReselect(tab: new, count: reselect.count + 1) }
            }
            tab = new
        })
    }

    var body: some View {
        TabView(selection: selection) {
            NavigationStack(path: $paths[0]) { HomeTab() }.journeyBarBelow()
                .tabItem { Label { Text("Home") } icon: { Image(tab == 0 ? "tab_home_solid" : "tab_home") } }.tag(0)
            NavigationStack(path: $paths[1]) { StopsTab() }.journeyBarBelow()
                .tabItem { Label { Text("Stops") } icon: { Image(tab == 1 ? "tab_pin_solid" : "tab_pin") } }.tag(1)
            NavigationStack(path: $paths[2]) { RoutesTab() }.journeyBarBelow()
                .tabItem { Label { Text("Routes") } icon: { Image(tab == 2 ? "tab_routes_solid" : "tab_routes") } }.tag(2)
            NavigationStack(path: $paths[3]) { MapTab(shown: tab == 3) }.journeyBarBelow()
                .tabItem { Label { Text("Map") } icon: { Image(tab == 3 ? "tab_map_solid" : "tab_map") } }.tag(3)
            NavigationStack(path: $paths[4]) { PlanTab() }.journeyBarBelow()
                .tabItem { Label { Text("Plan") } icon: { Image(tab == 4 ? "tab_plan_solid" : "tab_plan") } }.tag(4)
        }
        .journeyMode()
        .brandTint()
        .environment(\.tabReselect, reselect)
        .environment(\.tabSwitch, TabSwitch(to: { tab = $0 }, plan: {
            ActiveJourney.shared.open = false
            UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first?.dismiss(animated: true)
            paths[4] = NavigationPath()
            tab = 4
        }))
        .environment(\.openLine, OpenLine { paths[2].append(RouteTarget(line: $0)) })
        // (after Home has its departures: the Routes tab's lines, read and grouped off the main thread)
        .task { try? await Task.sleep(for: .seconds(1)); await RoutesViewModel.shared.warm() }
        .environment(settings)
        .preferredColorScheme(settings.appearance.scheme)
        .environment(\.locale, settings.language == .auto ? Locale.current : L10n.locale)
        .id(settings.language)
        .onOpenURL { url in
            // The journey on the lock screen or in the Dynamic Island
            if url.host == "journey" {
                // (from a warning's button: the other ways on from that ride)
                let ways = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "ways" }?.value.flatMap { Int($0) }
                ActiveJourney.shared.show(after: .milliseconds(400), ways: ways)
                return
            }
            // A widget, the followed trip or a notification tapped: its page on the Home tab
            let station = StationTarget(url: url), trip = TripTarget(url: url)
            guard station != nil || trip != nil else { return }
            ActiveJourney.shared.open = false
            tab = 0
            paths[0] = NavigationPath()
            if let station { paths[0].append(station) } else if let trip { paths[0].append(trip) }
        }
    }
}

// The tabs' first pages, each behind a view with nothing in it that changes. ContentView's body runs on every tab tap and every
// page pushed; a page made there directly gets new models each time (thrown away at once) and may be drawn again.
private struct HomeTab: View { var body: some View { HomeView() } }
private struct StopsTab: View { var body: some View { StationsView() } }
private struct RoutesTab: View { var body: some View { RoutesView() } }
private struct PlanTab: View { var body: some View { PlannerView() } }
private struct MapTab: View {
    let shown: Bool
    var body: some View { MapView().environment(\.tabShown, shown) }
}

private extension View {
    /// Buttons and links in the brand colour, said outright before iOS 26 (see timetableApp). From iOS 26 the accent colour does
    /// it, and a tint here would also colour the toolbar's glass buttons.
    @ViewBuilder func brandTint() -> some View {
        if #available(iOS 26, *) { self } else { tint(Theme.accent) }
    }
}

#Preview {
    ContentView()
}

struct NavigationPathKey: EnvironmentKey {
    static var defaultValue: Binding<NavigationPath> = .constant(NavigationPath())
}

extension EnvironmentValues {
    var navigationPath: Binding<NavigationPath> {
        get { self[NavigationPathKey.self] }
        set { self[NavigationPathKey.self] = newValue }
    }
}
