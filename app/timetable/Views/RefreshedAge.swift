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
    /// Older than this it is red: the times may no longer be right
    static let oldSeconds = 120
    @Environment(AppSettings.self) private var settings

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let age = max(0, Int(ctx.date.timeIntervalSince(updated)))
            let text = age < 60 ? "\(age)s" : "\(age / 60) \(tr("min"))"
            let color = age >= Self.oldSeconds ? Theme.late : Theme.secondary
            HStack(spacing: 5) {
                // Mynaui clock, like the rest of the app's icons
                Image("icon_clock").resizable().scaledToFit().frame(width: 13, height: 13)
                RollingText(value: text, size: 13, color: color, down: false, animated: settings.animateNumbers)
            }
            // One digit more pushes the stopwatch aside: the box keeps its width, so what moves is inside the animation
            .frame(minWidth: 64, alignment: .trailing)
            .animation(.snappy(duration: 0.35), value: text.count)
            .font(.system(size: 13)).foregroundStyle(color).monospacedDigit()
        }
    }
}
