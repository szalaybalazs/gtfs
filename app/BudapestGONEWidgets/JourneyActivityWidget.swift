//
//  JourneyActivityWidget.swift
//  BudapestGONEWidgets
//
//  The started journey on the lock screen and in the Dynamic Island: what to do now and in how many minutes, and the vehicles from this one on.
//

import ActivityKit
import SwiftUI
import WidgetKit

private typealias JourneyState = JourneyActivityAttributes.ContentState

struct JourneyActivityWidget: Widget {
    private let url = URL(string: "\(SharedDefaults.urlScheme)://journey")

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: JourneyActivityAttributes.self) { context in
            let state = context.state, step = state.now(context.isStale)
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Mark(step: step)
                    if let trouble = state.trouble {
                        // (coloured text can't be read on the translucent card: a solid chip, the sentence in the text's colour)
                        if let word = state.troubleWord { TroubleChip(word: word, risky: state.risky) }
                        Text(trouble).font(.system(size: 13, weight: .semibold)).foregroundStyle(.primary).lineLimit(2)
                        Spacer(minLength: 0)
                    } else {
                        Text(step?.headsign ?? "").font(.system(size: 15, weight: .medium)).lineLimit(1)
                        Spacer(minLength: 8)
                        if step?.line != nil { Delay(delay: step?.delay) }
                    }
                }
                Headline(state: state, step: step)
                Ahead(state: state, stale: context.isStale)
            }
            .padding(16)
            .activityBackgroundTint(Color(.systemBackground).opacity(0.35))
            .activitySystemActionForegroundColor(.primary)
            .widgetURL(url)
        } dynamicIsland: { context in
            let state = context.state, step = state.now(context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Mark(step: step).padding(.leading, 12).padding(.top, 6) }
                DynamicIslandExpandedRegion(.trailing) { if step?.line != nil { Delay(delay: step?.delay).padding(.trailing, 12).padding(.top, 8) } }
                DynamicIslandExpandedRegion(.center) { Text(step?.headsign ?? "").font(.system(size: 15, weight: .medium)).lineLimit(1) }
                DynamicIslandExpandedRegion(.bottom) {
                    // (clear of the island's round corners, which are larger than the lock screen card's)
                    VStack(alignment: .leading, spacing: 8) { Headline(state: state, step: step); Ahead(state: state, stale: context.isStale) }
                        .padding(.horizontal, 12).padding(.bottom, 10)
                }
            } compactLeading: {
                if let line = step?.line { LineBadge(line: line, fit: true, pill: true).scaleEffect(0.9) } else { Image(systemName: "figure.walk") }
            } compactTrailing: {
                Minutes(step: step, countdown: state.countdown, short: true).font(.system(size: 14, weight: .semibold)).frame(maxWidth: 52)
            } minimal: {
                Minutes(step: step, countdown: state.countdown, short: true).font(.system(size: 11, weight: .semibold)).minimumScaleFactor(0.6)
            }
            .widgetURL(url)
        }
    }
}

private extension JourneyState {
    /// The first step, or the second once the first has ended with nobody awake to say so; nil: you are there
    func now(_ stale: Bool) -> JourneyActivityAttributes.Step? { steps.dropFirst(stale ? 1 : 0).first }
}

private struct Mark: View {
    let step: JourneyActivityAttributes.Step?
    var body: some View {
        if let line = step?.line { LineBadge(line: line) } else { Image(systemName: step == nil ? "checkmark" : "figure.walk").font(.system(size: 17, weight: .semibold)).frame(height: 24) }
    }
}

/// How long until the step ends. Counted down by the system, also while the app sleeps: "1 hr, 30 min", then "42 min". With the
/// app awake (`countdown`, see ContentState): "3 hr" from two hours up, "2½ min" under three minutes, seconds in the last one.
/// The last walk has none: nobody walks to the second, and there is no hurry any more (owner, 2026-12-18).
private struct Minutes: View {
    let step: JourneyActivityAttributes.Step?
    var countdown: String? = nil
    /// The island's small ends: one field only
    var short = false
    var body: some View {
        if step?.kind == .walk { Image(systemName: "figure.walk") }
        else if let end = step?.until {
            if let countdown, countdown != "h", countdown != "s" { Text(countdown).monospacedDigit().lineLimit(1) }
            else {
                let hours = countdown == "h", seconds = countdown == "s"
                Text(.currentDate, format: .timer(countingDownIn: end.addingTimeInterval(-12 * 3600)..<end, showsHours: !seconds, maxFieldCount: hours || seconds || short ? 1 : 2,
                                                  maxPrecision: .seconds(hours ? 3600 : seconds ? 1 : 60)))
                    .textVariant(.sizeDependent).monospacedDigit().lineLimit(1).multilineTextAlignment(.trailing)
                    .environment(\.locale, L10n.locale)
            }
        } else { Image(systemName: "checkmark") }
    }
}

private struct Headline: View {
    let state: JourneyState
    let step: JourneyActivityAttributes.Step?

    private var minutes: some View {
        Minutes(step: step, countdown: state.countdown).font(.system(size: 28, weight: .bold)).minimumScaleFactor(0.6).frame(maxWidth: 150, alignment: .trailing)
    }

    private var title: String {
        switch step?.kind {
        case .leave: tr("Leave for")
        case .board: tr("Leaves from")
        case .ride: tr("Get off at")
        case .walk: tr("Walk to")
        case nil: tr("You’re there")
        }
    }

    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 13)).foregroundStyle(.secondary)
                Text(step?.place ?? state.destination).font(.system(size: 20, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
            }
            Spacer(minLength: 8)
            // (as a mask: iOS 27.2 draws a shortened text in the light theme's black, whatever the theme)
            if step?.kind != .walk { minutes.hidden().overlay { Rectangle().fill(.primary).mask { minutes } } }
        }
    }
}

/// The vehicles from this one on, in order, and when you arrive
private struct Ahead: View {
    let state: JourneyState
    let stale: Bool
    var body: some View {
        // (off one vehicle, the next is the one shown above)
        let rides = state.rides.dropFirst(stale && state.steps.first?.kind == .ride ? 1 : 0)
        HStack(spacing: 6) {
            ForEach(Array(rides.enumerated()), id: \.offset) { i, line in
                if i > 0 { Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(.secondary) }
                LineBadge(line: line, fit: true)
            }
            Spacer(minLength: 0)
            Text(tr("arrive \(TimeFormat.clock(state.arrival))")).foregroundStyle(.secondary)
        }
        .font(.system(size: 13, weight: .medium)).monospacedDigit().lineLimit(1).frame(minHeight: 24)
    }
}
