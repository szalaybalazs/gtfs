//
//  LineBadge.swift
//  timetable
//

import SwiftUI
import Flow

/// Badges of several lines, in line order.
struct LineBadges: View {
    let lines: [LineRef]
    var small = true
    /// Big stations have dozens of lines: show the most important ones and "+N".
    var limit = 10
    /// The timetable view: with several lines, each badge takes the colour its minutes have there.
    var recolor = false

    @Environment(\.colorScheme) private var scheme

    /// The timetable's shade of this line (LineVariants, same as its minutes), for the current light / dark appearance.
    private func recolored(_ l: LineRef, among all: [LineRef]) -> LineRef {
        guard recolor, Set(all.map { timetableLineBase($0.shortName) }).count > 1,
              let v = LineVariants.forTimetable(all)[timetableLineBase(l.shortName)] else { return l }
        let bg = scheme == .dark ? v.dark : v.light
        return LineRef(routeId: l.routeId, shortName: l.shortName, color: bg, textColor: LineVariants.textOn(bg), type: l.type)
    }

    var body: some View {
        let sorted = lines.sorted(by: lineOrder)
        HFlow(itemSpacing: 4, rowSpacing: 4) {
            ForEach(sorted.prefix(limit), id: \.routeId) { LineBadge(line: recolored($0, among: sorted), small: small) }
            if sorted.count > limit {
                Text("+\(sorted.count - limit)").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            }
        }
    }
}

/// Small marker glyph (front door, low-floor, ...), hidden when switched off in Settings.
struct MarkerIcon: View {
    @Environment(AppSettings.self) private var settings
    let marker: Marker
    /// Overrides the legend wording: on one trip the icon says that trip is accessible, not that every vehicle is.
    var label: String?

    var body: some View {
        if settings.shows(marker) {
            Image(systemName: marker.symbol)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityLabel(label ?? marker.title)
        }
    }
}
