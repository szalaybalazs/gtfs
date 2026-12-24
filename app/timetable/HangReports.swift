//
//  HangReports.swift
//  timetable
//
//  iOS measures when the app stops answering, crashes or works the processor too hard, and hands over where it was (MetricKit, at the
//  next start or the next day). Kept on the device only, the last ten, for a developer to copy off: Library/Application Support/hangs/*.json in the app's container.
//

import Foundation
import MetricKit

final class HangReports: NSObject, MXMetricManagerSubscriber {
    static let shared = HangReports()
    private static let kept = 10
    private let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("hangs", isDirectory: true)

    func start() {
        MXMetricManager.shared.add(self)
        // Those handed over before, too (iOS keeps them for about a day)
        Task.detached(priority: .background) { self.keep(MXMetricManager.shared.pastDiagnosticPayloads) }
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) { keep(payloads) }

    private func keep(_ payloads: [MXDiagnosticPayload]) {
        let found = payloads.filter { !($0.hangDiagnostics ?? []).isEmpty || !($0.crashDiagnostics ?? []).isEmpty || !($0.cpuExceptionDiagnostics ?? []).isEmpty }
        guard !found.isEmpty else { return }
        let files = FileManager.default
        try? files.createDirectory(at: folder, withIntermediateDirectories: true)
        for p in found {
            try? p.jsonRepresentation().write(to: folder.appendingPathComponent("\(Int(p.timeStampEnd.timeIntervalSince1970)).json"), options: .atomic)
        }
        let names = ((try? files.contentsOfDirectory(atPath: folder.path)) ?? []).sorted()
        for n in names.dropLast(Self.kept) { try? files.removeItem(at: folder.appendingPathComponent(n)) }
    }
}
