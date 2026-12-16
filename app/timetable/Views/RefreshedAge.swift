//
//  RefreshedAge.swift
//  timetable
//
//  How old a live position is: a stopwatch and the age ("40s", "3 min"), right aligned, nothing else.
//  The same as the web's RefreshedAge component.
//

import SwiftUI

struct RefreshedAge: View {
    let updated: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let age = max(0, Int(ctx.date.timeIntervalSince(updated)))
            let text = age < 60 ? "\(age)s" : "\(age / 60) \(tr("min"))"
            HStack(spacing: 5) {
                // Mynaui clock, like the rest of the app's icons
                Image("icon_clock").resizable().scaledToFit().frame(width: 13, height: 13)
                // No rolling digits (the web has them): it changes every second, so the animation never ended, and it is drawn on
                // the main thread while the map's sheet is dragged
                Text(text)
            }
            .font(.system(size: 13)).foregroundStyle(Theme.secondary).monospacedDigit()
        }
    }
}
