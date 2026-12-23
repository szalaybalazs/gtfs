//
//  TripActivityWidget.swift
//  BudapestGONEWidgets
//
//  A followed trip on the lock screen and in the Dynamic Island. Its countdown and bar run by themselves; when the vehicle
//  leaves your stop and when you are there, the system draws it again (the stale date, see TripActivity.swift).
//

import ActivityKit
import SwiftUI
import WidgetKit

struct TripActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TripActivityAttributes.self) { context in
            LockScreen(trip: context.attributes, state: context.state, phase: context.state.phase(stale: context.isStale))
                .padding(16)
                // See-through like the system's own player, light or dark with the phone; the text is the matching black or white
                .activityBackgroundTint(Color(.systemBackground).opacity(0.35))
                .activitySystemActionForegroundColor(.primary)
                .widgetURL(url(context.attributes))
        } dynamicIsland: { context in
            let trip = context.attributes, state = context.state, phase = state.phase(stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { LineBadge(line: trip.line, onBlack: true).padding(.leading, 4).padding(.top, 4) }
                DynamicIslandExpandedRegion(.trailing) { Delay(delay: state.delay).padding(.trailing, 4).padding(.top, 6) }
                DynamicIslandExpandedRegion(.center) { Text(trip.headsign).font(.system(size: 15, weight: .medium)).lineLimit(1) }
                DynamicIslandExpandedRegion(.bottom) { Progress(state: state, phase: phase).padding(.horizontal, 4) }
            } compactLeading: {
                LineBadge(line: trip.line, fit: true, pill: true, onBlack: true).scaleEffect(0.9)
            } compactTrailing: {
                ClockDown(state: state, phase: phase).font(.system(size: 14, weight: .semibold)).frame(width: 46)
            } minimal: {
                ClockDown(state: state, phase: phase).font(.system(size: 11, weight: .semibold)).minimumScaleFactor(0.6)
            }
            .widgetURL(url(trip))
        }
    }

    private func url(_ t: TripActivityAttributes) -> URL { TripTarget(tripId: t.tripId, serviceDate: t.serviceDate, from: t.from).url }
}

private typealias TripState = TripActivityAttributes.ContentState

private struct ClockDown: View {
    let state: TripState
    let phase: TripState.Phase
    var body: some View {
        if phase == .arrived { Image(systemName: "checkmark") } else {
            let end = phase == .waiting ? state.boardAt : state.alightAt
            Text(timerInterval: end.addingTimeInterval(-12 * 3600)...end, countsDown: true).monospacedDigit().multilineTextAlignment(.trailing)
        }
    }
}

struct Delay: View {
    let delay: Int?
    var body: some View {
        let minutes = Int((Double(abs(delay ?? 0)) / 60).rounded())
        // A solid dot carries the colour, the words keep the text's own: coloured text can't be read on the translucent card
        HStack(spacing: 5) {
            if delay == nil { Text(tr("Scheduled")).foregroundStyle(.secondary) }
            // (the app's own rule: under a minute is on time)
            else if RealtimeStatus(realtime: true, delay: delay) == .onTime { dot(Color(hex: "#22c55e")); Text(tr("On time")) }
            else { dot((delay ?? 0) > 0 ? TroubleChip.red : Color(hex: "#a855f7")); Text((delay ?? 0) > 0 ? tr("\(minutes) min late") : tr("\(minutes) min early")) }
        }
        .foregroundStyle(.primary)
        .font(.system(size: 13, weight: .semibold)).lineLimit(1)
    }

    private func dot(_ color: Color) -> some View { Circle().fill(color).frame(width: 9, height: 9) }
}

/// How old the times are: a stopwatch and a clock the system runs by itself
struct Updated: View {
    let at: Date
    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: "stopwatch").font(.system(size: 11, weight: .medium))
            // A running clock takes all the width it can get: as wide as "00:00" here
            Text("00:00").hidden().overlay(alignment: .leading) { Text(at, style: .timer).lineLimit(1) }
        }
        .font(.system(size: 13)).monospacedDigit().foregroundStyle(.secondary)
    }
}

private struct LockScreen: View {
    let trip: TripActivityAttributes
    let state: TripState
    let phase: TripState.Phase
    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                LineBadge(line: trip.line)
                Text(trip.headsign).font(.system(size: 15, weight: .medium)).lineLimit(1)
                Spacer(minLength: 8)
                if phase != .arrived { Updated(at: state.updated) }
                Delay(delay: state.delay)
            }
            Progress(state: state, phase: phase)
        }
    }
}

private struct Progress: View {
    let state: TripState
    let phase: TripState.Phase

    var body: some View {
        VStack(spacing: 8) {
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(phase == .waiting ? tr("Leaves from") : phase == .riding ? tr("Get off at") : tr("You’re there")).font(.system(size: 13)).foregroundStyle(.secondary)
                    Text(phase == .waiting ? state.board : state.alight).font(.system(size: 20, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
                }
                Spacer(minLength: 8)
                ClockDown(state: state, phase: phase).font(.system(size: 28, weight: .bold)).frame(maxWidth: 120, alignment: .trailing)
            }
            if phase == .riding {
                ProgressView(timerInterval: state.boardAt...state.alightAt, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() }).tint(.primary)
            } else {
                ProgressView(value: phase == .arrived ? 1 : 0).tint(.primary)
            }
            HStack {
                Text("\(TimeFormat.clock(state.boardAt)) \(state.board)").lineLimit(1)
                Spacer(minLength: 12)
                Text("\(TimeFormat.clock(state.alightAt)) \(state.alight)").lineLimit(1)
            }
            .font(.system(size: 12, weight: .medium)).monospacedDigit().foregroundStyle(.secondary)
        }
    }
}
