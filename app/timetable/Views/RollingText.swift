//
//  RollingText.swift
//  timetable
//
//  A number whose changed digits roll, the system's way (`.numericText`), new ones always from above. The system draws each frame of
//  it on the main thread, so it runs only where it is seen: not scrolled out of view, not on a covered page or another tab, not
//  while a finger scrolls.
//

import SwiftUI

struct RollingText: View {
    let value: String
    var size: CGFloat
    var weight: Font.Weight = .regular
    var color: Color = .primary
    var animated = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The page is in front, and this part of it is on the screen
    @State private var inFront = false
    @State private var onScreen = false

    var body: some View {
        let roll = animated && inFront && onScreen && !reduceMotion && RunLoop.main.currentMode != .tracking
        Text(value).font(.system(size: size, weight: weight)).monospacedDigit().lineLimit(1).fixedSize()
            .foregroundStyle(color)
            .contentTransition(roll ? .numericText(countsDown: true) : .identity)
            // Short: what changes every second must come to rest in between
            .animation(roll ? .snappy(duration: 0.3) : nil, value: value)
            .onGeometryChange(for: Bool.self) { $0.frame(in: .global).intersects(UIScreen.main.bounds) } action: { onScreen = $0 }
            .onAppear { inFront = true }
            .onDisappear { inFront = false }
    }
}

/// Clocks that tick on the whole second, all together: digits that roll at the same time cost about as much as one that does.
extension TimelineSchedule where Self == PeriodicTimelineSchedule {
    static var seconds: PeriodicTimelineSchedule { .periodic(from: .wholeSecond, by: 1) }
}

extension Date {
    static var wholeSecond: Date { Date(timeIntervalSinceReferenceDate: Date.now.timeIntervalSinceReferenceDate.rounded(.down)) }
}
