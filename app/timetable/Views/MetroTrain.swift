//
//  MetroTrain.swift
//  timetable
//
//  A metro train as you see it from the platform, and the door that stops nearest the way out or the next line (T-93). Only that: a
//  rounded square for each carriage, its doors as grey lines standing on the bottom edge, the one to use in the brand colour (owner, 2026-12-24).
//

import SwiftUI

struct MetroTrain: View {
    let plan: MetroDoors.Plan

    private static let gap: CGFloat = 4, largest: CGFloat = 46

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: Self.gap) {
                ForEach(plan.frontRight ? (1...plan.cars).reversed() : Array(1...plan.cars), id: \.self) { carriage($0) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                if plan.spots.count > 2, plan.spots.allSatisfy({ $0.place == nil }) {
                    line(tr("Any of the marked doors is good"))
                } else {
                    ForEach(plan.spots, id: \.self) { s in line([tr("Carriage \(s.car), door \(s.door) from the front"), s.place].compactMap { $0 }.joined(separator: " · ")) }
                }
            }
        }
    }

    private func line(_ text: String) -> some View {
        Text(text).font(.app(size: 13, weight: .medium)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
    }

    private func carriage(_ car: Int) -> some View {
        let shape = RoundedRectangle(cornerRadius: 9, style: .continuous)
        return shape.fill(Theme.surface)
            .overlay { shape.strokeBorder(Color.secondary.opacity(0.45), lineWidth: 1.5) }
            .overlay {
                GeometryReader { g in
                    let doors = plan.frontRight ? (1...MetroDoors.doors).reversed() : Array(1...MetroDoors.doors)
                    HStack(alignment: .bottom, spacing: 0) {
                        ForEach(doors, id: \.self) { door in
                            let it = plan.spots.contains { $0.car == car && $0.door == door }
                            Rectangle().fill(it ? Theme.accent : Color.secondary.opacity(0.35)).frame(width: it ? 4 : 2.5, height: g.size.height * 0.6).frame(maxWidth: .infinity)
                        }
                    }
                    // (clear of the corners' curve)
                    .padding(.horizontal, 5)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                }
            }
            .clipShape(shape)
            .aspectRatio(1, contentMode: .fit)
            .frame(maxWidth: Self.largest)
    }
}
