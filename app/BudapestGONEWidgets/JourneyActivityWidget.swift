//
//  JourneyActivityWidget.swift
//  BudapestGONEWidgets
//
//  The started journey on the lock screen and in the Dynamic Island: what to do now, with its countdown, and the vehicles after it.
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
                        Text(trouble).font(.system(size: 13, weight: .semibold)).foregroundStyle(state.risky ? .orange : .red).lineLimit(2)
                        Spacer(minLength: 0)
                    } else {
                        Text(step?.headsign ?? "").font(.system(size: 15, weight: .medium)).lineLimit(1)
                        Spacer(minLength: 8)
                        if step?.line != nil {
                            if let at = state.updated { Updated(at: at) }
                            Delay(delay: step?.delay)
                        }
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
                DynamicIslandExpandedRegion(.leading) { Mark(step: step).padding(.leading, 4).padding(.top, 4) }
                DynamicIslandExpandedRegion(.trailing) { if step?.line != nil { Delay(delay: step?.delay).padding(.trailing, 4).padding(.top, 6) } }
                DynamicIslandExpandedRegion(.center) { Text(step?.headsign ?? "").font(.system(size: 15, weight: .medium)).lineLimit(1) }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) { Headline(state: state, step: step); Ahead(state: state, stale: context.isStale) }.padding(.horizontal, 4)
                }
            } compactLeading: {
                if let line = step?.line { LineBadge(line: line, fit: true, pill: true).scaleEffect(0.9) } else { Image(systemName: "figure.walk") }
            } compactTrailing: {
                StepClock(step: step).font(.system(size: 14, weight: .semibold)).frame(width: 46)
            } minimal: {
                StepClock(step: step).font(.system(size: 11, weight: .semibold)).minimumScaleFactor(0.6)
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

private struct StepClock: View {
    let step: JourneyActivityAttributes.Step?
    var body: some View {
        if let end = step?.until {
            Text(timerInterval: end.addingTimeInterval(-12 * 3600)...end, countsDown: true).monospacedDigit().multilineTextAlignment(.trailing)
        } else { Image(systemName: "checkmark") }
    }
}

private struct Headline: View {
    let state: JourneyState
    let step: JourneyActivityAttributes.Step?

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
            StepClock(step: step).font(.system(size: 28, weight: .bold)).frame(maxWidth: 120, alignment: .trailing)
        }
    }
}

/// The vehicles still to board, each with its time, and when you arrive
private struct Ahead: View {
    let state: JourneyState
    let stale: Bool
    var body: some View {
        // (the one being waited for has left once the step has ended by itself)
        let gone = stale && state.steps.first?.kind == .board ? 1 : 0
        HStack(spacing: 10) {
            ForEach(Array(state.rides.dropFirst(gone).prefix(3).enumerated()), id: \.offset) { _, r in
                HStack(spacing: 4) { LineBadge(line: r.line, fit: true); Text(TimeFormat.clock(r.departure)) }
            }
            Spacer(minLength: 0)
            Text(tr("arrive \(TimeFormat.clock(state.arrival))")).foregroundStyle(.secondary)
        }
        .font(.system(size: 13, weight: .medium)).monospacedDigit().lineLimit(1)
    }
}
