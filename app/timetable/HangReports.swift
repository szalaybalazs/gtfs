//
//  HangReports.swift
//  timetable
//
//  iOS measures when the app stops answering and hands over where it was stuck (MetricKit, usually the next day). Kept on the
//  device only, the last ten, for a developer to copy off: Library/Application Support/hangs/*.json in the app's container.
//

import Foundation
import MetricKit

final class HangReports: NSObject, MXMetricManagerSubscriber {
    static let shared = HangReports()
    private static let kept = 10
    private let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("hangs", isDirectory: true)

    func start() { MXMetricManager.shared.add(self) }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let hangs = payloads.filter { !($0.hangDiagnostics ?? []).isEmpty }
        guard !hangs.isEmpty else { return }
        let files = FileManager.default
        try? files.createDirectory(at: folder, withIntermediateDirectories: true)
        for p in hangs {
            try? p.jsonRepresentation().write(to: folder.appendingPathComponent("\(Int(p.timeStampEnd.timeIntervalSince1970)).json"), options: .atomic)
        }
        let names = ((try? files.contentsOfDirectory(atPath: folder.path)) ?? []).sorted()
        for n in names.dropLast(Self.kept) { try? files.removeItem(at: folder.appendingPathComponent(n)) }
    }
}
