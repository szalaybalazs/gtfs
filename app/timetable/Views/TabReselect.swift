//
//  TabReselect.swift
//  timetable
//
//  Tapping the tab you are already on: pop to its first screen, and if already there, scroll to the top.
//

import SwiftUI

struct TabReselect: Equatable {
    var tab = -1
    var count = 0
}

private struct TabReselectKey: EnvironmentKey { static let defaultValue = TabReselect() }

extension EnvironmentValues {
    var tabReselect: TabReselect {
        get { self[TabReselectKey.self] }
        set { self[TabReselectKey.self] = newValue }
    }
}

private struct ScrollToTopOnReselect: ViewModifier {
    let tab: Int
    @Environment(\.tabReselect) private var reselect
    @State private var position = ScrollPosition()

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .onChange(of: reselect) { _, r in
                if r.tab == tab { withAnimation(.easeOut(duration: 0.3)) { position.scrollTo(edge: .top) } }
            }
    }
}

/// Goes to another tab (Home's "Browse lines" and "See all"), as a tap on the tab bar would.
/// Equal whatever its closure: ContentView makes a new one on every tab change, and a value that differs each time would
/// redraw every reader (all of Home) before the tapped tab could show.
struct TabSwitch: Equatable {
    var to: (Int) -> Void = { _ in }
    /// The planner's first page, whatever is open over the tabs
    var plan: () -> Void = {}
    static func == (_: TabSwitch, _: TabSwitch) -> Bool { true }
}

private struct TabSwitchKey: EnvironmentKey { static let defaultValue = TabSwitch() }
private struct TabShownKey: EnvironmentKey { static let defaultValue = true }

extension EnvironmentValues {
    var tabSwitch: TabSwitch {
        get { self[TabSwitchKey.self] }
        set { self[TabSwitchKey.self] = newValue }
    }
    /// The tab this view is in is the one on screen. A hidden tab's `.task`s go on running: one that polls checks this.
    var tabShown: Bool {
        get { self[TabShownKey.self] }
        set { self[TabShownKey.self] = newValue }
    }
}

extension View {
    /// Put on a tab's root ScrollView / Form.
    func scrollsToTopOnReselect(tab: Int) -> some View { modifier(ScrollToTopOnReselect(tab: tab)) }
}
