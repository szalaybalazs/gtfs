//
//  timetableApp.swift
//  timetable
//
//  Created by Balázs Szalay on 2025. 02. 08..
//

import SwiftUI

@main
struct timetableApp: App {
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Before iOS 26 the tab bar drops its background while nothing reaches under it (a page still loading): keep it
        if #unavailable(iOS 26) {
            let bar = UITabBarAppearance()
            bar.configureWithDefaultBackground()
            UITabBar.appearance().scrollEdgeAppearance = bar
        }
        // Departures come from the offline schedule once it is loaded (the API until then)
        DeparturesViewModel.offline = { await ScheduleStore.shared.departures($0) }
        DeparturesViewModel.updates = { await ScheduleStore.shared.watch($0) }
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                // Asked for early, so the screens that need where you are have it
                .task { _ = await LocationManager.shared.currentLocation() }
                .task {
                    await ScheduleStore.shared.refreshIfNeeded()
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        Task { await ScheduleStore.shared.refreshRealtimeNow() }
                        Task { _ = await LocationManager.shared.currentLocation() }
                        Task {
                            await ScheduleStore.shared.refreshIfNeeded()
                        }
                    }
                }
        }
    }
}
