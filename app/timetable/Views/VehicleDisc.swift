//
//  VehicleDisc.swift
//  timetable
//
//  The map vehicle marker, same as web/src/lib/mapIcons.ts vehicleIcon.
//

import SwiftUI

private struct ArrowTriangle: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.midX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
        p.closeSubpath()
        return p
    }
}

struct VehicleDisc: View {
    let line: LineRef?
    let bearing: Double?
    var selected = false
    /// Zoomed out: just a small route-coloured dot.
    var compact = false
    @Environment(\.colorScheme) private var scheme

    /// The halo behind the disc: always there, grown in from the middle when selected (not shown or hidden at once).
    private func halo(_ color: Color) -> some View {
        Circle().fill(color).padding(-7)
            .scaleEffect(selected ? 1 : 0.6)
            .opacity(selected ? 1 : 0)
            .animation(.spring(response: 0.25, dampingFraction: 0.8), value: selected)
    }

    var body: some View {
        // No line assigned: a slate grey of its own, so it does not read as one of the line colours
        let bg = line.map { l in l.color.map { Color(hex: $0) } ?? LineCategory.of(l).tint } ?? Color(hex: "#6b727e")
        let fg = Color(hex: line?.textColor ?? "#ffffff")
        let label = line?.shortName ?? ""
        let long = label.count > 3
        let size: CGFloat = long ? 34 : 28
        // One view for both looks: zooming out shrinks the disc to a dot and fades the number and arrow
        // (web: data-disc, 0.25 s ease; fades 0.15-0.2 s)
        let d: CGFloat = compact ? 14 : size
        ZStack {
            if let bearing {
                ArrowTriangle().fill(scheme == .dark ? Color.white : bg).frame(width: 10, height: 7)
                    .offset(y: -(size / 2 + 3.5))
                    .rotationEffect(.degrees(bearing))
                    .opacity(compact ? 0 : 1)
                    .animation(.easeOut(duration: 0.15), value: compact)
            }
            Circle().fill(bg)
                .overlay(Circle().stroke(Color.white, lineWidth: 2))
                .overlay(Text(label).font(.system(size: long ? 10 : 12, weight: .bold)).foregroundStyle(fg)
                    .lineLimit(1).minimumScaleFactor(0.6).padding(.horizontal, 2)
                    .opacity(compact ? 0 : 1)
                    .animation(.easeOut(duration: 0.2), value: compact))
                .background { halo(bg.opacity(compact ? 0.3 : 0.25)) }
                .frame(width: d, height: d)
        }
        .frame(width: size + 28, height: size + 28)
        .scaleEffect(selected ? (compact ? 1.3 : 1.15) : 1)
        .animation(.spring(response: 0.2, dampingFraction: 0.8), value: selected)
        .animation(.easeInOut(duration: 0.25), value: compact)
    }
}
