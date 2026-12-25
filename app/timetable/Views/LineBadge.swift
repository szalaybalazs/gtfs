//
//  LineBadge.swift
//  timetable
//

import SwiftUI

/// Badges of several lines, in line order: as many as fit on two rows, then "+N". Where `expands`, a tap on that shows them all.
struct LineBadges: View {
    let lines: [LineRef]
    /// The timetable view: with several lines, each badge takes the colour its minutes have there.
    var recolor = false
    var expands = false
    /// Room the last row leaves at its end (a header card's corner)
    var corner: CGFloat = 0

    @Environment(\.colorScheme) private var scheme
    /// As wide as a card's content until it is measured
    @State private var width = UIScreen.main.bounds.width - 64
    @State private var all = false
    private static let gap: CGFloat = 4, rowsShown = 2

    /// The timetable's shade of this line (LineVariants, same as its minutes), for the current light / dark appearance.
    private func recolored(_ l: LineRef, among all: [LineRef]) -> LineRef {
        guard recolor, Set(all.map { timetableLineBase($0.shortName) }).count > 1,
              let v = LineVariants.forTimetable(all)[timetableLineBase(l.shortName)] else { return l }
        let bg = scheme == .dark ? v.dark : v.light
        return LineRef(routeId: l.routeId, shortName: l.shortName, color: bg, textColor: LineVariants.textOn(bg), type: l.type)
    }

    var body: some View {
        let sorted = lines.sorted(by: lineOrder)
        let widths = sorted.map { LineBadge.width($0) }
        let full = Self.rows(widths, width: width, last: corner)
        let folds = full.count > Self.rowsShown
        let rows = folds && !all ? Self.rows(widths, width: width, last: corner + moreWidth, most: Self.rowsShown) : full
        let hidden = sorted.count - (rows.last?.upperBound ?? 0)
        VStack(alignment: .leading, spacing: Self.gap) {
            ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                HStack(spacing: Self.gap) {
                    ForEach(sorted[row], id: \.routeId) { LineBadge(line: recolored($0, among: sorted)) }
                    if folds, !all, i == rows.count - 1 { more("+\(hidden)", "chevron.down") }
                }
            }
            if folds, all { more(tr("Show less"), "chevron.up") }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    /// "+12" and its chevron
    private var moreWidth: CGFloat { (expands ? 50 : 32) + Self.gap }

    @ViewBuilder private func more(_ text: String, _ chevron: String) -> some View {
        let label = HStack(spacing: 3) {
            Text(text).font(.app(size: 14, weight: .semibold)).monospacedDigit()
            if expands { Image(systemName: chevron).font(.app(size: 11, weight: .semibold)) }
        }
        .foregroundStyle(expands ? Theme.accent : Theme.secondary).fixedSize()
        .padding(.horizontal, 4).frame(height: 24 * TextScale.factor)
        if expands {
            Button { withAnimation(.smooth(duration: 0.3)) { all.toggle() } } label: { label.contentShape(Rectangle().inset(by: -8)) }
                .buttonStyle(.plain)
                .accessibilityLabel(all ? tr("Show less") : tr("Show all"))
        } else { label }
    }

    /// Which badges go on which row. The last row leaves `last` free at its end; with `most` rows the rest is left out.
    private static func rows(_ widths: [CGFloat], width: CGFloat, last: CGFloat, most: Int = .max) -> [Range<Int>] {
        func fill(from start: Int, _ room: CGFloat) -> Int {
            var x: CGFloat = 0, i = start
            while i < widths.count, x + widths[i] <= room || i == start { x += widths[i] + gap; i += 1 }
            return i
        }
        var out: [Range<Int>] = [], at = 0
        while at < widths.count, out.count < most {
            var end = fill(from: at, width)
            // The last row: what doesn't fit beside the corner goes to one more
            if end == widths.count || out.count == most - 1 { end = fill(from: at, width - last) }
            out.append(at..<end)
            at = end
        }
        return out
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
                // Grows with the text only as far as the text beside it does (a text style of the system's grows further)
                .font(.app(size: 13))
                // One box for all: the system's drawings are not equally wide, and the room round them made uneven gaps
                .frame(width: 15 * TextScale.factor, height: 15 * TextScale.factor)
                .foregroundStyle(.secondary)
                .accessibilityLabel(label ?? marker.title)
        }
    }
}
