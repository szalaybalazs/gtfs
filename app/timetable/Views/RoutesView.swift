//
//  RoutesView.swift
//  timetable
//
//  All lines: category chips on top, lines as BKK-coloured tiles grouped by mode, search
//  (web/src/pages/RoutesPage.tsx, CategoryChips.tsx, RouteTile.tsx).
//

import SwiftUI
import Flow

private func fold(_ s: String?) -> String { (s ?? "").folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil) }

/// Black or white, whichever reads better on this background.
private func onColor(_ hex: String) -> Color {
    let h = hex.replacingOccurrences(of: "#", with: "")
    guard h.count == 6, let v = Int(h, radix: 16) else { return .white }
    let (r, g, b) = (Double((v >> 16) & 255) / 255, Double((v >> 8) & 255) / 255, Double(v & 255) / 255)
    return 0.299 * r + 0.587 * g + 0.114 * b > 0.6 ? .black : .white
}

/// A line as a big coloured tile with the badge's 2:1 proportions.
struct RouteTile: View {
    let line: LineRef
    var compact = false

    var body: some View {
        // The shape decides the size (full cell width, 2:1, or 112x56 compact); the label only sits on it
        BadgeShape()
            .fill(Color(hex: line.color ?? "#000000"))
            .overlay { BadgeShape().stroke(Color.lineEdge(line.color), lineWidth: 1).padding(0.5) }
            .aspectRatio(2, contentMode: .fit)
            .frame(width: compact ? 112 : nil)
            .frame(maxWidth: compact ? nil : .infinity, maxHeight: compact ? nil : .infinity)
            .overlay {
                LineLabel(name: line.shortName ?? line.routeId, size: compact ? 24 : 18)
                    .minimumScaleFactor(0.6)
                    .foregroundStyle(Color(hex: line.textColor ?? "#ffffff"))
                    .padding(.horizontal, 4)
            }
    }
}

struct RoutesView: View {
    @State private var model = RoutesViewModel.shared
    @Environment(\.openLine) private var openLine
    @State private var store = FavoritesStore.shared
    @State private var searchText = ""
    @State private var category: LineCategory?

    private var searching: Bool { !searchText.trimmingCharacters(in: .whitespaces).isEmpty }

    private var sections: [RoutesPage.Section] { model.page.sections.filter { category == nil || $0.category == category } }

    private func above(_ s: RoutesPage.Section) -> Int { sections.prefix { $0.id != s.id }.reduce(0) { $0 + $1.lines.count + $1.replacements.count } }

    /// In the picked type, by search (accent-insensitive; line-number matches first).
    private var found: [LineRef] {
        let q = fold(searchText.trimmingCharacters(in: .whitespaces))
        func score(_ r: RouteInfo) -> Int? {
            let name = fold(r.line.shortName)
            if name == q { return 0 }
            if name.hasPrefix(q) { return 1 }
            if fold(r.desc).contains(q) || fold(r.longName).contains(q) || name.contains(q) { return 2 }
            return nil
        }
        return model.routes.filter { category == nil || (replacesCategory($0.line) ?? LineCategory.of($0.line)) == category }
            .compactMap { r in score(r).map { (r.line, $0) } }.sorted { $0.1 < $1.1 }.map(\.0)
    }

    var body: some View {
        TabPage(title: "Routes", tab: 2, refresh: { await model.load() }) {
            // Not lazy, and it must stay so: on iOS 18 a lazy stack here estimates the heights of unbuilt rows and the
            // page scrolls down by itself as they are corrected
            VStack(alignment: .leading, spacing: Theme.gap) {
                SearchField(prompt: "Search lines", text: $searchText)
                chips
                if let message = model.state.errorMessage {
                    ErrorView(message: message) { await model.load() }
                }
                let found = searching ? found : []
                if searching {
                    VStack(spacing: 0) {
                        SectionTitle("Best matches")
                        LineTiles(lines: Array(found.prefix(40)), open: openLine.to)
                    }
                    .headedSection()
                } else {
                    ForEach(sections) { g in
                        VStack(alignment: .leading, spacing: 0) {
                            HStack(spacing: 8) {
                                ModeIcon(category: g.category, size: 28)
                                Text(g.category.title).font(.app(size: 20, weight: .bold))
                                Text("\(g.lines.count)").font(.app(size: 15)).foregroundStyle(Theme.secondary)
                            }
                            .padding(.horizontal, 4).padding(.bottom, Theme.headingGap)
                            LineTiles(lines: g.lines, above: above(g), open: openLine.to)
                            if !g.replacements.isEmpty {
                                HStack(spacing: 4) {
                                    Text("Replacement buses").fontWeight(.semibold)
                                    Text("\(g.replacements.count)").foregroundStyle(Theme.secondary)
                                }
                                .font(.app(size: 15)).foregroundStyle(Theme.secondary)
                                .padding(.top, Theme.gap).padding(.bottom, Theme.headingGap).padding(.horizontal, 4)
                                LineTiles(lines: g.replacements, above: above(g) + g.lines.count, open: openLine.to)
                            }
                        }
                        .headedSection()
                    }
                }
                if !model.loaded && model.state.errorMessage == nil {
                    TileGrid {
                        ForEach(0..<24, id: \.self) { _ in
                            BadgeShape().fill(Theme.fill)
                        }
                    }
                    .skeleton()
                } else if model.loaded && (searching ? found.isEmpty : sections.isEmpty) {
                    Text("No such line").foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(24)
                }
            }
        }
        .task {
            if !model.current { await model.load() }
            // Favourite lines are the likeliest next tap: have their pages ready
            for r in store.lines { RouteCache.prefetch(r.routeId) }
        }
        .transitDestinations()
    }

    private var chips: some View {
        let metro = model.page.metro.map { Color(hex: $0) }
        return HFlow(itemSpacing: 8, rowSpacing: 8) {
            Button { category = nil } label: {
                Text("All").font(.app(size: 14, weight: .medium))
                    .foregroundStyle(category == nil ? Color.white : Color.primary)
                    .padding(.horizontal, 12).padding(.vertical, 4)
                    .background(category == nil ? Theme.accent : Theme.fill, in: Capsule())
            }
            ForEach(model.page.sections) { section in
                let c = section.category, bg = section.chip
                let on = category == c
                // Metro lines each have their own colour: when picked, the chip runs through all of them
                let gradient = c == .metro && metro.count > 1 ? LinearGradient(colors: metro, startPoint: .leading, endPoint: .trailing) : nil
                // Metro: the small icon carries the gradient too when not picked. The pictogram keeps its own colour; picked, it sits on that same colour, so it flips to black / white
                let icon: Color = !on ? c.tint : gradient != nil ? .white : onColor(bg)
                Button { category = c } label: {
                    HStack(spacing: 6) {
                        ModeIcon(category: c, size: 20, flat: on ? icon : nil)
                        Text(c.title).font(.app(size: 14, weight: .medium))
                            .foregroundStyle(!on ? Color.primary : gradient != nil ? Color.white : onColor(bg))
                    }
                    // Same inset on the left, top and bottom: the 20 pt icon is concentric with the pill's round end
                    .padding(.leading, 4).padding(.trailing, 12).padding(.vertical, 4)
                    .background {
                        if on, let gradient { Capsule().fill(gradient) }
                        else { Capsule().fill(on ? Color(hex: bg) : Theme.fill).overlay { if on { Capsule().strokeBorder(Color.lineEdge(bg), lineWidth: 1) } } }
                    }
                }
            }
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Goes to a line's page on this tab. Equal whatever its closure, as `TabSwitch`
struct OpenLine: Equatable {
    var to: (LineRef) -> Void = { _ in }
    static func == (_: OpenLine, _: OpenLine) -> Bool { true }
}
private struct OpenLineKey: EnvironmentKey { static let defaultValue = OpenLine() }
extension EnvironmentValues {
    var openLine: OpenLine {
        get { self[OpenLineKey.self] }
        set { self[OpenLineKey.self] = newValue }
    }
}

/// Lines as tiles, drawn rather than built: seven hundred links with a shape, a border and a text each held the main thread for about
/// half a second when the tab first opened (2026-12-23). A canvas for every eight rows, each of a height known beforehand, so nothing
/// shifts while scrolling; the ones below the first screen are drawn in the frames after.
private struct LineTiles: View {
    let lines: [LineRef]
    /// Lines on the page before these: what is well below the first screen is drawn a little later
    var above = 0
    let open: (LineRef) -> Void
    @State private var width = UIScreen.main.bounds.width - 32
    private static let rows = 8

    var body: some View {
        let (n, cell) = TileGridLayout.metrics(width, minimum: 72), size = n * Self.rows
        VStack(spacing: TileGridLayout.spacing) {
            ForEach(Array(stride(from: 0, to: lines.count, by: size)), id: \.self) { i in
                Tiles(lines: Array(lines[i..<min(i + size, lines.count)]), columns: n, cell: cell, later: (above + i) / n >= 16 ? (above + i) / size : 0, open: open)
            }
        }
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { if $0 > 0 { width = $0 } }
    }

    private struct Tiles: View {
        let lines: [LineRef]
        let columns: Int
        let cell: CGFloat
        /// 0: on the first screen, drawn at once; else how many blocks down it is, and it waits a few frames
        let later: Int
        let open: (LineRef) -> Void
        @State private var shown = false
        @State private var pressed: Int?
        @Environment(\.colorScheme) private var scheme
        @Environment(\.accessibilityEnabled) private var assisted

        private var step: CGSize { CGSize(width: cell + TileGridLayout.spacing, height: cell / 2 + TileGridLayout.spacing) }

        var body: some View {
            Group {
                if shown || later == 0 { canvas } else { Color.clear }
            }
            .frame(height: CGFloat((lines.count + columns - 1) / columns) * step.height - TileGridLayout.spacing)
            .task { if later > 0, !shown { try? await Task.sleep(for: .milliseconds(150 + 25 * later)); shown = true } }
        }

        private var canvas: some View {
            Canvas { context, _ in
                // UIKit's text drawing: SwiftUI's own took four times as long as everything else here together
                context.withCGContext { cg in
                    UIGraphicsPushContext(cg)
                    defer { UIGraphicsPopContext() }
                    let font = UIFont.systemFont(ofSize: 18 * TextScale.factor, weight: .bold), side = font.pointSize * 0.95
                    let dark = scheme == .dark, snow = UIImage(named: "snow")
                    for (i, line) in lines.enumerated() {
                        let rect = CGRect(x: CGFloat(i % columns) * step.width, y: CGFloat(i / columns) * step.height, width: cell, height: cell / 2)
                        let hex = line.color ?? "#000000"
                        cg.saveGState()
                        cg.setAlpha(pressed == i ? 0.5 : 1)
                        cg.addPath(BadgeShape().path(in: rect).cgPath)
                        cg.setFillColor(UIColor(Color(hex: hex)).cgColor)
                        cg.fillPath()
                        if dark, Color.nearBlack(hex) {
                            cg.addPath(BadgeShape().path(in: rect.insetBy(dx: 0.5, dy: 0.5)).cgPath)
                            cg.setStrokeColor(UIColor(white: 1, alpha: 0.45).cgColor)
                            cg.setLineWidth(1)
                            cg.strokePath()
                        }
                        let (label, flake) = LineLabel.parts(line.shortName ?? line.routeId)
                        let text = NSAttributedString(string: label, attributes: [.font: font, .foregroundColor: UIColor(Color(hex: line.textColor ?? "#ffffff"))])
                        let size = text.size(), extra = flake ? side + 1.8 : 0
                        let scale = min(1, (cell - 8) / (size.width + extra))
                        cg.translateBy(x: rect.midX, y: rect.midY)
                        cg.scaleBy(x: scale, y: scale)
                        text.draw(at: CGPoint(x: -(size.width + extra) / 2, y: -size.height / 2))
                        if flake { snow?.withTintColor(UIColor(Color(hex: line.textColor ?? "#ffffff")), renderingMode: .alwaysOriginal).draw(in: CGRect(x: (size.width - extra) / 2 + 1.8, y: -side / 2, width: side, height: side)) }
                        cg.restoreGState()
                    }
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { p in
                let i = Int(p.y / step.height) * columns + Int(p.x / step.width)
                guard p.x >= 0, p.y >= 0, Int(p.x / step.width) < columns, i < lines.count else { return }
                tap(i)
            }
            // (built only for VoiceOver and the like: 700 buttons are what this view is there to avoid)
            .accessibilityChildren {
                if assisted {
                    TileGrid(minimum: 72) {
                        ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                            Button { tap(i) } label: { Color.clear.frame(width: cell, height: cell / 2) }.accessibilityLabel(line.shortName ?? line.routeId)
                        }
                    }
                }
            }
        }

        private func tap(_ i: Int) {
            pressed = i
            RouteCache.prefetch(lines[i].routeId)
            open(lines[i])
            Task { try? await Task.sleep(for: .milliseconds(300)); pressed = nil }
        }
    }
}

/// Equal 2:1 cells, as many per row as fit at least 72 pt wide. Not lazy: every cell's size follows from the width alone,
/// so the scroll view's content height is exact and nothing shifts while scrolling.
private struct TileGridLayout: Layout {
    let minimum: CGFloat
    static let spacing: CGFloat = 8
    private var spacing: CGFloat { Self.spacing }

    private func metrics(_ width: CGFloat) -> (columns: Int, cell: CGFloat) { Self.metrics(width, minimum: minimum) }

    static func metrics(_ width: CGFloat, minimum: CGFloat) -> (columns: Int, cell: CGFloat) {
        let w = width.isFinite && width > 0 ? width : 320
        var n = max(1, Int(((w + spacing) / (minimum + spacing)).rounded(.down)))
        // Five in a row where four would fit and five are still 52 wide (a phone; owner's trial, 2026-12-18)
        if n == 4, (w - spacing * 4) / 5 >= 52 { n = 5 }
        return (n, (w - spacing * CGFloat(n - 1)) / CGFloat(n))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let (n, cell) = metrics(proposal.width ?? 320)
        let rows = (subviews.count + n - 1) / n
        let w = proposal.width ?? 320
        return CGSize(width: w, height: rows == 0 ? 0 : CGFloat(rows) * (cell / 2) + CGFloat(rows - 1) * spacing)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (n, cell) = metrics(bounds.width)
        for (i, v) in subviews.enumerated() {
            let x = bounds.minX + CGFloat(i % n) * (cell + spacing), y = bounds.minY + CGFloat(i / n) * (cell / 2 + spacing)
            v.place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(width: cell, height: cell / 2))
        }
    }
}

struct TileGrid<Content: View>: View {
    var minimum: CGFloat = 72
    @ViewBuilder var content: Content
    var body: some View { TileGridLayout(minimum: minimum) { content } }
}
