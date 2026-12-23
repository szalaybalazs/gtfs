//
//  MetroTrain.swift
//  timetable
//
//  A metro train from above, its front on the left, with the doors that stop nearest the way out or the next line marked (T-93).
//

import SwiftUI

struct MetroTrain: View {
    let plan: MetroDoors.Plan
    /// Where these doors lead: the next line, or nil for the way out
    let next: LineRef?
    let color: Color
    /// The line's own text colour, on its carriage
    let onColor: Color

    private static let gap: CGFloat = 3, height: CGFloat = 30, marker: CGFloat = 18
    private func marked(_ car: Int) -> [Int] { plan.spots.filter { $0.car == car }.map(\.door) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // (M2's and M4's carriages are joined by a gangway, M3's stand apart)
            HStack(spacing: plan.cars == 6 ? Self.gap : 1.5) {
                ForEach(1...plan.cars, id: \.self) { carriage($0) }
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                if plan.spots.count > 2, plan.spots.allSatisfy({ $0.place == nil }) {
                    line(tr("Any of the marked doors is good"))
                } else {
                    ForEach(plan.spots, id: \.self) { s in line([tr("Carriage \(s.car), door \(s.door) from the front"), s.place].compactMap { $0 }.joined(separator: " · ")) }
                }
            }
        }
        .frame(maxWidth: 320, alignment: .leading)
    }

    private func line(_ text: String) -> some View {
        Text(text).font(.app(size: 13, weight: .medium)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
    }

    private func carriage(_ car: Int) -> some View {
        let here = marked(car), on = !here.isEmpty, front = car == 1
        let fill = on ? color : color.opacity(0.16), nose: CGFloat = front ? 13 : 4
        let shape = UnevenRoundedRectangle(topLeadingRadius: nose, bottomLeadingRadius: nose, bottomTrailingRadius: 4, topTrailingRadius: 4, style: .continuous)
        return VStack(spacing: 3) {
            // Above its door: the stairs up, or the next line's colour
            slots(Self.marker) { door in
                if here.contains(door) {
                    ZStack {
                        Circle().fill(next?.color.map { Color(hex: $0) } ?? Theme.accent)
                        Image(systemName: next == nil ? "figure.stairs" : "arrow.triangle.swap").font(.system(size: 9, weight: .bold))
                            .foregroundStyle(next?.textColor.map { Color(hex: $0) } ?? .white)
                    }
                    .frame(width: Self.marker, height: Self.marker)
                }
            }
            shape.fill(fill)
                // The driver's window: that end goes first
                .overlay(alignment: .leading) {
                    if front { Capsule().fill(on ? onColor.opacity(0.85) : color.opacity(0.55)).frame(width: 3, height: Self.height - 14).padding(.leading, 4) }
                }
                .overlay { Text("\(car)").font(.app(size: 13, weight: .bold)).foregroundStyle(on ? onColor : Theme.secondary).offset(y: 2) }
                // Its doors, on the edge at the platform
                .overlay(alignment: .top) {
                    slots(4) { door in
                        let it = here.contains(door)
                        UnevenRoundedRectangle(bottomLeadingRadius: 2, bottomTrailingRadius: 2)
                            .fill(it ? onColor : on ? onColor.opacity(0.35) : color.opacity(0.5)).frame(width: it ? 10 : 7, height: it ? 4 : 2.5)
                            .frame(height: 4, alignment: .top)
                    }
                }
                .clipShape(shape)
                .frame(height: Self.height)
        }
        .frame(maxWidth: .infinity)
    }

    /// The carriage's doors, evenly along it
    private func slots<Content: View>(_ height: CGFloat, @ViewBuilder _ content: @escaping (Int) -> Content) -> some View {
        HStack(spacing: 0) {
            ForEach(1...MetroDoors.doors, id: \.self) { door in
                // (a marker is wider than its share: it hangs over its neighbours')
                Color.clear.frame(maxWidth: .infinity).overlay { content(door).fixedSize() }
            }
        }
        .frame(height: height)
    }
}
