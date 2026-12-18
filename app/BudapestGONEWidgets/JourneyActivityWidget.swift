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
            // What is wrong is a header of its own: beside the vehicle's badge it read as if that vehicle were the one missed
            VStack(alignment: .leading, spacing: 0) {
                if state.trouble != nil { Trouble(state: state).padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                    .background(state.troubleTint.opacity(0.55)) }
                VStack(alignment: .leading, spacing: 10) {
                    Headline(state: state, step: step)
                    if step?.line != nil { Ahead(state: state, stale: context.isStale) }
                }
                .padding(.horizontal, 16).padding(.top, state.trouble == nil ? 14 : 12).padding(.bottom, 12)
            }
            .activityBackgroundTint(Color(.systemBackground).opacity(0.35))
            .activitySystemActionForegroundColor(.primary)
            .widgetURL(url)
        } dynamicIsland: { context in
            let state = context.state, step = state.now(context.isStale)
            // (after this vehicle: the next one's line)
            let rides = state.rides.dropFirst(context.isStale && state.steps.first?.kind == .ride ? 1 : 0)
            let lost = state.trouble != nil && !state.risky
            return DynamicIsland {
                // Beside the camera: when you arrive, and the line after this one. One inset all round (16), no more for the corners
                DynamicIslandExpandedRegion(.leading) {
                    Text(tr("arrive \(TimeFormat.clock(state.arrival))")).font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(.secondary)
                        .lineLimit(1).minimumScaleFactor(0.8).padding(.leading, 8).padding(.top, 8)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if let next = rides.dropFirst().first {
                        HStack(spacing: 5) {
                            Text(tr("then")).font(.system(size: 13, weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
                            LineBadge(line: next)
                        }
                        .padding(.trailing, 8).padding(.top, 6)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 10) {
                        Headline(state: state, step: step)
                        // (the island's corners are 44 round and the inset is 16: 28 follows them)
                        if state.trouble != nil { Trouble(state: state).padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                            .background(state.troubleTint.opacity(0.6), in: RoundedRectangle(cornerRadius: 28, style: .continuous)) }
                    }
                    .padding(.horizontal, 8).padding(.top, 4).padding(.bottom, 8)
                }
            } compactLeading: {
                if let line = step?.line { LineBadge(line: line, fit: true, pill: true).scaleEffect(0.9) } else { Image(systemName: "figure.walk") }
            } compactTrailing: {
                // A change that is lost takes the minutes' place: that is what has to be seen (owner, 2026-12-18)
                if lost { Lost() }
                else { Minutes(step: step, countdown: state.countdown, short: true).font(.system(size: 14, weight: .semibold)).frame(maxWidth: 52) }
            } minimal: {
                if lost { Lost() }
                else { Minutes(step: step, countdown: state.countdown, short: true).font(.system(size: 11, weight: .semibold)).minimumScaleFactor(0.6) }
            }
            .widgetURL(url)
        }
    }
}

/// The red mark of a lost change in the island's small forms
private struct Lost: View {
    var body: some View {
        Image(systemName: "exclamationmark").font(.system(size: 12, weight: .heavy)).foregroundStyle(.white)
            .frame(width: 20, height: 20).background(TroubleChip.red, in: Circle())
    }
}

/// What is wrong, if anything: its word on a chip, then the sentence in the text's colour (coloured text can't be read on the card)
private struct Trouble: View {
    let state: JourneyState
    var body: some View {
        if let trouble = state.trouble {
            HStack(spacing: 8) {
                if let word = state.troubleWord { TroubleChip(word: word, risky: state.risky) }
                Text(trouble).font(.system(size: 13, weight: .semibold)).foregroundStyle(.primary).lineLimit(2).minimumScaleFactor(0.85)
            }
        }
    }
}

private extension JourneyState {
    var troubleTint: Color { trouble == nil ? .clear : risky ? TroubleChip.amber : TroubleChip.red }
    /// The first step, or the second once the first has ended with nobody awake to say so; nil: you are there
    func now(_ stale: Bool) -> JourneyActivityAttributes.Step? { steps.dropFirst(stale ? 1 : 0).first }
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

    /// Before boarding: the line and where it is headed, then where it leaves from. On board the heading no longer matters: the
    /// line and "Get off at", then the stop, large. So the large text is what to look for: on the vehicle's front, then on its display.
    var body: some View {
        let place = step?.place ?? state.destination, waiting = step?.line != nil && step?.kind != .ride
        // The last walk, or there: one line, with the arrival beside it (a line for each was mostly empty)
        if step?.line == nil {
            HStack(alignment: .firstTextBaseline) {
                (Text(title + (step == nil ? "" : " ")).foregroundStyle(.secondary) + Text(step == nil ? "" : place).fontWeight(.semibold))
                    .font(.system(size: 17)).lineLimit(2).minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                Text(tr("arrive \(TimeFormat.clock(state.arrival))")).font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
            }
        } else {
        // (the minutes stand on the stop's line: they are that line's number)
        HStack(alignment: .lastTextBaseline) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 7) {
                    if let line = step?.line { LineBadge(line: line) }
                    if waiting { Text(step?.headsign ?? "").font(.system(size: 18, weight: .bold)).lineLimit(1).minimumScaleFactor(0.75) }
                    else { Text(title).font(.system(size: 15)).foregroundStyle(.secondary).lineLimit(1) }
                }
                .frame(minHeight: 24)
                if waiting {
                    (Text(title + " ").foregroundStyle(.secondary) + Text(place).fontWeight(.semibold))
                        .font(.system(size: 15)).lineLimit(2).minimumScaleFactor(0.85)
                } else {
                    Text(place).font(.system(size: 19, weight: .bold)).lineLimit(2).minimumScaleFactor(0.75)
                }
            }
            Spacer(minLength: 8)
            // (as a mask: iOS 27.2 draws a shortened text in the light theme's black, whatever the theme)
            if step?.kind != .walk { minutes.hidden().overlay { Rectangle().fill(.primary).mask { minutes } } }
        }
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
            // What comes after the vehicle above: "then", its badge, and so on. On the last vehicle only the arrival, lower
            if rides.count > 1 {
                Text(tr("then")).foregroundStyle(.secondary)
                ForEach(Array(rides.dropFirst().enumerated()), id: \.offset) { i, line in
                    if i > 0 { Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(.secondary) }
                    // (the standard 2:1 badge while they fit: three at most)
                    LineBadge(line: line, fit: rides.count > 4)
                }
                Spacer(minLength: 0)
            }
            Text(tr("arrive \(TimeFormat.clock(state.arrival))")).foregroundStyle(.secondary)
        }
        .font(.system(size: 13, weight: .medium)).monospacedDigit().lineLimit(1).frame(minHeight: rides.count > 1 ? 24 : 0)
    }
}
