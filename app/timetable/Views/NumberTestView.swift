//
//  NumberTestView.swift
//  timetable
//
//  Settings > Number test: many counters at once, and what they cost. For comparing ways to draw them (not translated: a tool).
//

import SwiftUI
import UIKit

struct NumberTestView: View {
    enum Style: String, CaseIterable { case rolling = "Rolling", plain = "Plain" }
    @State private var count = 60
    @State private var style = Style.rolling
    @State private var up = false
    @State private var meter = MainThreadMeter()

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                Picker(selection: $style) { ForEach(Style.allCases, id: \.self) { Text(verbatim: $0.rawValue).tag($0) } } label: { Text(verbatim: "Style") }
                Picker(selection: $count) { ForEach([1, 5, 20, 60], id: \.self) { Text(verbatim: "\($0)").tag($0) } } label: { Text(verbatim: "Counters") }
                Toggle(isOn: $up) { Text(verbatim: "Count up") }
                // Its own view: new readings don't redraw the counters
                Readings(meter: meter)
                counters
            }
            .pickerStyle(.segmented)
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle(Text(verbatim: "Number test")).navigationBarTitleDisplayMode(.inline)
        .onAppear { meter.start() }
        .onDisappear { meter.stop() }
        .onChange(of: "\(style)\(count)\(up)") { meter.restart() }
    }

    private var counters: some View {
        TimelineView(.seconds) { context in
            let s = Int(context.date.timeIntervalSinceReferenceDate)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 12) {
                ForEach(0..<count, id: \.self) { i in
                    let n = (s + i * 7) % 60
                    RollingText(value: "\(up ? n : 59 - n)", size: 24, weight: .bold, animated: style == .rolling)
                }
            }
        }
    }
}

private struct Readings: View {
    let meter: MainThreadMeter
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: String(format: "Main thread busy: %.1f %%", meter.shown.busy * 100))
            Text(verbatim: "Late frames: \(meter.shown.late) of \(meter.shown.frames)")
            Text(verbatim: String(format: "Longest wait: %.0f ms", meter.shown.longest * 1000))
            Text(verbatim: "Over the last \(meter.shown.seconds) s").foregroundStyle(Theme.secondary)
        }
        .font(.system(size: 15)).monospacedDigit()
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// How busy the main thread is (its own processor time) and how many frames came late, since the last `restart`, read every 5 s.
@MainActor @Observable
private final class MainThreadMeter: NSObject {
    struct Reading { var busy = 0.0, late = 0, frames = 0, longest = 0.0, seconds = 0 }
    private struct Run { var began = 0.0, cpu = 0.0, read = 0.0, last = 0.0 }
    private(set) var shown = Reading()
    @ObservationIgnored private var now = Reading()
    @ObservationIgnored private var run = Run()
    @ObservationIgnored private var link: CADisplayLink?

    func start() {
        guard link == nil else { return }
        restart()
        let l = CADisplayLink(target: self, selector: #selector(tick))
        l.add(to: .main, forMode: .common)
        link = l
    }
    func stop() { link?.invalidate(); link = nil }
    func restart() {
        let t = CACurrentMediaTime()
        run = Run(began: t, cpu: Self.used(), read: t)
        now = Reading(); shown = now
    }

    @objc private func tick(_ l: CADisplayLink) {
        let t = CACurrentMediaTime()
        if run.last > 0 {
            now.frames += 1
            if t - run.last > l.duration * 1.5 { now.late += 1 }
            now.longest = max(now.longest, t - run.last)
        }
        run.last = t
        guard t - run.read >= 5 else { return }
        run.read = t
        now.busy = (Self.used() - run.cpu) / (t - run.began)
        now.seconds = Int(t - run.began)
        shown = now
    }

    /// Processor seconds the calling (main) thread has used
    private static func used() -> Double { Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)) / 1e9 }
}
