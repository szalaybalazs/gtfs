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
        ActiveJourney.register()
        TripFollower.shared.restore()
        HangReports.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            TextSized { ContentView() }
                // Asked for early, so the screens that need where you are have it
                .task { _ = await LocationManager.shared.currentLocation() }
                .task {
                    await ScheduleStore.shared.refreshIfNeeded()
                }
                .task { await TabByPlace.open() }
                // Testing on a phone nobody is holding: started with KEEP_AWAKE=1 (devicectl ... --environment-variables), the screen stays on
                .task { if ProcessInfo.processInfo.environment["KEEP_AWAKE"] == "1" { UIApplication.shared.isIdleTimerDisabled = true } }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background {
                        JourneyAwake.shared.back()
                        TripFollower.shared.scheduleRefresh()
                        ActiveJourney.shared.scheduleRefresh()
                        TabByPlace.left = true
                    }
                    if phase == .active {
                        JourneyAwake.shared.front()
                        Task { await TripFollower.shared.update() }
                        Task { await ActiveJourney.shared.refresh() }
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
            await ActiveJourney.shared.scheduleRefresh()
            await TripFollower.shared.update()
            await ActiveJourney.shared.refresh()
        }
    }
}

/// The phone's text size, up to the largest ordinary one (T-72). Texts sized by `Font.app` read the setting when they are
/// drawn, so a change of it draws the app anew.
private struct TextSized<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    @ViewBuilder var content: Content
    var body: some View { content.id(size).dynamicTypeSize(...DynamicTypeSize.xxxLarge) }
}
