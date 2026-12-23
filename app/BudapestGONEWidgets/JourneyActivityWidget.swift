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
                    // (on past the top: while the card grows from one line to two the system centres this in the old height or the new,
                    // and a strip of the card showed above the colour. The card's own shape cuts it off)
                    .background { state.troubleTint.opacity(0.55).padding(.top, -60) } }
                VStack(alignment: .leading, spacing: 10) {
                    let after = state.after(step, stale: context.isStale)
                    Headline(state: state, step: step, last: step?.line != nil && after.isEmpty)
                    if !after.isEmpty { Ahead(state: state, after: after) }
                }
                .padding(.horizontal, 16).padding(.top, state.trouble == nil ? 14 : 12).padding(.bottom, 12)
            }
            .activityBackgroundTint(Color(.systemBackground).opacity(0.35))
            .activitySystemActionForegroundColor(.primary)
            .widgetURL(url)
        } dynamicIsland: { context in
            let state = context.state, step = state.now(context.isStale)
            let lost = state.trouble != nil && !state.risky
            return DynamicIsland {
                // Beside the camera: when you arrive, and the line after this one. One inset all round (16), no more for the corners
                DynamicIslandExpandedRegion(.leading) {
                    Text(tr("arrive \(TimeFormat.clock(state.arrival))")).font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(.secondary)
                        .lineLimit(1).minimumScaleFactor(0.8).padding(.leading, 8).padding(.top, 8)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if let next = state.after(step, stale: context.isStale).first {
                        HStack(spacing: 5) {
                            Text(tr("then")).font(.system(size: 13, weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
                            LineBadge(line: next, onBlack: true)
                        }
                        .padding(.trailing, 8).padding(.top, 6)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 10) {
                        Headline(state: state, step: step, onBlack: true)
                        // (the island's corners are 44 round and the inset is 16: 28 follows them)
                        if state.trouble != nil { Trouble(state: state).padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                            .background(state.troubleTint.opacity(0.6), in: RoundedRectangle(cornerRadius: 28, style: .continuous)) }
                    }
                    .padding(.horizontal, 8).padding(.top, 4).padding(.bottom, 8)
                }
            } compactLeading: {
                if let line = step?.line { LineBadge(line: line, fit: true, pill: true, onBlack: true).scaleEffect(0.9) } else { Image(systemName: "figure.walk") }
            } compactTrailing: {
                // A change that is lost takes the minutes' place: that is what has to be seen (owner, 2026-12-18)
                if lost { Lost() }
                // (on the last walk the other end has the walking figure already: here, when you arrive)
                else if step?.kind == .walk { Text(TimeFormat.clock(state.arrival)).font(.system(size: 14, weight: .semibold)).monospacedDigit() }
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
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private extension JourneyState {
    var troubleTint: Color { trouble == nil ? .clear : risky ? TroubleChip.amber : TroubleChip.red }
    /// The first step, or the second once the first has ended with nobody awake to say so; nil: you are there
    func now(_ stale: Bool) -> JourneyActivityAttributes.Step? { steps.dropFirst(stale ? 1 : 0).first }
    /// The lines after what is shown above: after the vehicle you wait for or ride; all of them while you walk to the first
    func after(_ step: JourneyActivityAttributes.Step?, stale: Bool) -> [LineRef] {
        // (off one vehicle with nobody awake to say so: the next is the one shown above)
        let left = rides.dropFirst(stale && steps.first?.kind == .ride ? 1 : 0)
        return Array(step?.kind == .leave ? left : left.dropFirst())
    }
}

/// How long until the step ends. Counted down by the system, also while the app sleeps: "1 hr, 30 min", then "42 min". With the
/// app awake (`countdown`, see ContentState): "3 hr" from two hours up, "2½ min" under three minutes ("2 min" in the island, which has
/// no room for the half), "1:45" under two, "Leaves now" for the last seconds instead of a nought (owner, 2026-12-23).
/// The last walk has none: nobody walks to the second, and there is no hurry any more (owner, 2026-12-18).
private struct Minutes: View {
    let step: JourneyActivityAttributes.Step?
    var countdown: String? = nil
    /// The island's small ends: one field only
    var short = false
    var body: some View {
        if step?.kind == .walk { Image(systemName: "figure.walk") }
        else if let end = step?.until {
            let ahead = end.timeIntervalSinceNow
            if countdown == "now" || (ahead < 1 && ahead > -60) {
                Text(!short && step?.kind == .board ? tr("Leaves now") : tr("Now")).lineLimit(short ? 1 : 2).minimumScaleFactor(0.6).multilineTextAlignment(.trailing)
            }
            // (gone, with nothing after it: a vehicle you didn't catch)
            else if ahead <= -60 { Text(TimeFormat.clock(end)).monospacedDigit().lineLimit(1) }
            else if !short, let countdown, countdown != "h", countdown != "s" { Text(countdown).monospacedDigit().lineLimit(1) }
            // More than the timer's 12 hours away (a journey for another day read "12 hr"): the day and the time
            else if ahead > 12 * 3600 {
                Text(end, format: .dateTime.weekday(.abbreviated).hour().minute()).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
                    .environment(\.locale, L10n.locale).environment(\.timeZone, TimeFormat.budapest)
            } else {
                let hours = countdown == "h", seconds = countdown == "s"
                Text(.currentDate, format: .timer(countingDownIn: end.addingTimeInterval(-12 * 3600)..<end, showsHours: !seconds, maxFieldCount: hours || (short && !seconds) ? 1 : 2,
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
    /// On the last vehicle: nothing comes after it
    var last = false
    /// In the island
    var onBlack = false

    /// (no wider than "12 min" and never shrinking, since "1 minute" fitted at 0.9: with room for them, shrunk or not, the system's countdown writes whole words,
    /// "7 minutes", "0 seconds": seen in the simulator, 2026-12-18)
    private var minutes: some View {
        Minutes(step: step, countdown: state.countdown).font(.system(size: 28, weight: .bold)).frame(minWidth: 84, maxWidth: 112, alignment: .trailing)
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

    private var arrives: some View {
        Text(tr("arrive \(TimeFormat.clock(state.arrival))")).font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
            // (never cut: the stop's side goes first and squeezed it to "23:…"; that side can shrink its text)
            .fixedSize()
    }

    /// A sentence around something: "Get off %@ at" gives "Get off" and "at" (a language may put it first or last)
    private func around(_ sentence: String) -> (String, String) {
        let parts = sentence.components(separatedBy: "%@")
        return (parts.first?.trimmingCharacters(in: .whitespaces) ?? "", parts.dropFirst().first?.trimmingCharacters(in: .whitespaces) ?? "")
    }

    /// Each state is one sentence with its minutes (owner, 2026-12-18):
    /// - leaving: "Start walking to", then the stop, large: no vehicle yet, so it can't be taken for waiting at the stop;
    /// - waiting: the line and where it is headed, then "Leaves from <stop>";
    /// - on board: "Get off <small badge> at", then the stop, large: the heading no longer matters;
    /// - the last vehicle has the arrival under its minutes (no row of lines below it); the last walk and "there" are one line.
    var body: some View {
        let place = step?.place ?? state.destination
        if step?.line == nil {
            HStack(alignment: .firstTextBaseline) {
                (Text(title + (step == nil ? "" : " ")).foregroundStyle(.secondary) + Text(step == nil ? "" : place).fontWeight(.semibold))
                    .font(.system(size: 17)).lineLimit(2).minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                arrives
            }
        } else {
            // (the minutes stand on the stop's line: they are that line's number. With the arrival under them, in the middle)
            HStack(alignment: last ? .center : .lastTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    switch step?.kind {
                    case .leave:
                        Text(tr("Start walking to")).font(.system(size: 15)).foregroundStyle(.secondary).lineLimit(1).frame(minHeight: 24)
                        Text(place).font(.system(size: 19, weight: .bold)).lineLimit(2).minimumScaleFactor(0.75)
                    case .ride:
                        let (a, b) = around(step?.terminus == true ? tr("Get off %@ at the terminus") : tr("Get off %@ at"))
                        HStack(spacing: 6) {
                            if !a.isEmpty { Text(a) }
                            if let line = step?.line { LineBadge(line: line, fit: true, onBlack: onBlack) }
                            if !b.isEmpty { Text(b).minimumScaleFactor(0.75) }
                        }
                        .font(.system(size: 15)).foregroundStyle(.secondary).lineLimit(1).frame(minHeight: 24)
                        Text(place).font(.system(size: 19, weight: .bold)).lineLimit(2).minimumScaleFactor(0.75)
                    default:
                        HStack(spacing: 7) {
                            if let line = step?.line { LineBadge(line: line, onBlack: onBlack) }
                            Text(step?.headsign ?? "").font(.system(size: 18, weight: .bold)).lineLimit(1).minimumScaleFactor(0.75)
                        }
                        .frame(minHeight: 24)
                        (Text(title + " ").foregroundStyle(.secondary) + Text(place).fontWeight(.semibold))
                            .font(.system(size: 15)).lineLimit(2).minimumScaleFactor(0.85)
                    }
                }
                // (first: the countdown takes all the width it is offered, and a stop's name wrapped beside an empty half)
                .layoutPriority(1)
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 2) {
                    // (as a mask: iOS 27.2 draws a shortened text in the light theme's black, whatever the theme)
                    // (only there: it is a second running countdown, and before iOS 26 there is nothing to work around)
                    if #available(iOS 26, *) { minutes.hidden().overlay { Rectangle().fill(.primary).mask { minutes } } } else { minutes }
                    if last { arrives }
                }
            }
        }
    }
}

/// The vehicles from this one on, in order, and when you arrive
private struct Ahead: View {
    let state: JourneyState
    let after: [LineRef]
    var body: some View {
        HStack(spacing: 6) {
            Text(tr("then")).foregroundStyle(.secondary)
            ForEach(Array(after.enumerated()), id: \.offset) { i, line in
                if i > 0 { Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(.secondary) }
                // (the standard 2:1 badge while they fit)
                LineBadge(line: line, fit: after.count > 3)
            }
            Spacer(minLength: 0)
            Text(tr("arrive \(TimeFormat.clock(state.arrival))")).foregroundStyle(.secondary)
        }
        .font(.system(size: 13, weight: .medium)).monospacedDigit().lineLimit(1).frame(minHeight: 24)
    }
}
