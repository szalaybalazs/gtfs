//
//  timetableApp.swift
//  timetable
//
//  Created by Balázs Szalay on 2025. 02. 08..
//

import SwiftUI
import UserNotifications

@main
struct timetableApp: App {
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // The settings write the app's language where iOS reads it for its own texts (the Back label): as early as can be,
        // not when the first view asks for them
        _ = AppSettings.shared
        // Before iOS 26 the tab bar drops its background while nothing reaches under it (a page still loading): keep it
        if #unavailable(iOS 26) {
            let bar = UITabBarAppearance()
            bar.configureWithDefaultBackground()
            // The brand colour said outright: left to the app's accent colour, the chosen tab was iOS's blue in dark mode (iOS 18.6)
            let accent = UIColor(Theme.accent)
            for item in [bar.stackedLayoutAppearance, bar.inlineLayoutAppearance, bar.compactInlineLayoutAppearance] {
                item.selected.iconColor = accent
                item.selected.titleTextAttributes = [.foregroundColor: accent]
            }
            UITabBar.appearance().standardAppearance = bar
            UITabBar.appearance().scrollEdgeAppearance = bar
            UITabBar.appearance().tintColor = accent
        }
        // Departures come from the offline schedule once it is loaded (the API until then)
        DeparturesViewModel.offline = { await ScheduleStore.shared.departures($0) }
        DeparturesViewModel.updates = { await ScheduleStore.shared.watch($0) }
        DeparturesViewModel.lastAnswer = { await LastAnswers.shared.last($0) }
        DeparturesViewModel.saveAnswer = { await LastAnswers.shared.save($0, $1) }
        UNUserNotificationCenter.current().delegate = Reminders.shared
        TripFollower.shared.restore()
        HangReports.shared.start()
    }

    /// What is known live is written out on leaving the screen. iOS stops the app at once unless told that it is still busy.
    private static func storeLiveData() {
        let app = UIApplication.shared
        var id = UIBackgroundTaskIdentifier.invalid
        func end() { if id != .invalid { app.endBackgroundTask(id); id = .invalid } }
        id = app.beginBackgroundTask { end() }
        Task { @MainActor in
            await ScheduleStore.shared.storeRealtime()
            await LastAnswers.shared.store()
            end()
        }
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                // Asked for early, so the screens that need where you are have it
                .task { _ = await LocationManager.shared.currentLocation() }
                .task {
                    await ScheduleStore.shared.refreshIfNeeded()
                }
                .task { await TabByPlace.open() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background {
                        TripFollower.shared.scheduleRefresh()
                        TabByPlace.left = true
                        Self.storeLiveData()
                    }
                    if phase == .active {
                        Task { await TripFollower.shared.update() }
                        Task { await ScheduleStore.shared.refreshRealtimeNow() }
                        Task { _ = await LocationManager.shared.currentLocation() }
                        if TabByPlace.left { Task { await TabByPlace.open() } }
                        Task {
                            await ScheduleStore.shared.refreshIfNeeded()
                        }
                    }
                }
        }
        .backgroundTask(.appRefresh(TripFollower.refreshTask)) {
            await TripFollower.shared.scheduleRefresh()
            await TripFollower.shared.update()
        }
    }
}
