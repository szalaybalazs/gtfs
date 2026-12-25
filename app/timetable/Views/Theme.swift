//
//  Theme.swift
//  timetable
//
//  Colours, cards and small glyphs from the web app (web/src/index.css, Icons.tsx, realtimeStatus.ts).
//

import SwiftUI
import UIKit

enum Theme {
    private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }

    static let accent = dynamic(0xb5179e, 0xec5fd6)
    static let live = dynamic(0x16a34a, 0x4ade80)
    static let late = dynamic(0xdc2626, 0xf87171)
    static let early = dynamic(0x9333ea, 0xc084fc)
    static let canvas = Color(.systemGroupedBackground)
    static let surface = Color(.secondarySystemGroupedBackground)
    static let fill = Color(.tertiarySystemFill)
    static let separator = Color(.separator)
    static let secondary = Color(.secondaryLabel)

    // Vertical gaps between the things on a page (owner, 2026-12-25)
    /// Between neighbouring elements: cards, banner, search field, chips
    static let gap: CGFloat = 16
    /// Above a section with its own heading
    static let sectionGap: CGFloat = 24
    /// Between a heading and what it heads
    static let headingGap: CGFloat = 8

    /// Text colour for a time by how it relates to the schedule (web/src/lib/realtimeStatus.ts).
    static func color(_ status: RealtimeStatus) -> Color {
        switch status {
        case .scheduled: return .primary
        case .onTime: return live
        case .early: return early
        case .late: return late
        }
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
    }
}

/// White rounded card on the grey background; rows inside get separators.
struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) { content }
            .frame(maxWidth: .infinity)
            .background(Theme.surface)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// A list of rows with hairline separators between them.
struct RowList<Data: RandomAccessCollection, ID: Hashable, Row: View>: View {
    let data: Data
    let id: KeyPath<Data.Element, ID>
    /// For long lists (search results, a busy stop's lines board): only rows near the screen are built, without row animations.
    var lazy = false
    /// For results that change with every letter typed: rows come and go at once, nothing slides
    var still = false
    /// Drawn above the others (a row being dragged)
    var raised: (Data.Element) -> Bool = { _ in false }
    @ViewBuilder var row: (Data.Element) -> Row

    var body: some View {
        let items = Array(data)
        if lazy {
            LazyVStack(spacing: 0) {
                ForEach(items, id: id) { item in
                    VStack(spacing: 0) {
                        if items.first.map({ $0[keyPath: id] == item[keyPath: id] }) != true {
                            Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                        }
                        row(item)
                    }
                }
            }
        } else if still {
            animated(items).transaction { $0.animation = nil }
        } else {
            animated(items)
        }
    }

    private func animated(_ items: [Data.Element]) -> some View {
        VStack(spacing: 0) {
            // Keyed by the data's own id (not the position), so a row keeps its view as others come and go
            ForEach(items, id: id) { item in
                VStack(spacing: 0) {
                    if items.first.map({ $0[keyPath: id] == item[keyPath: id] }) != true {
                        Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                    }
                    row(item)
                }
                .zIndex(raised(item) ? 1 : 0)
                // Leaving: fade out in place, and the rows below close up (the card clips, so nothing may slide out sideways).
                // Arriving: slide in from above.
                .transition(.asymmetric(insertion: .opacity.combined(with: .move(edge: .top)), removal: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.35), value: items.map { $0[keyPath: id] })
        .clipped()
    }
}

/// Section heading: 20 pt bold, small side inset.
struct SectionTitle<Trailing: View>: View {
    let title: LocalizedStringKey
    /// The timetable is showing: an "i" after the title says its times are scheduled ones
    var timetableNote = false
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack {
            Text(title).font(.app(size: 20, weight: .bold))
            if timetableNote { TimetableNoteButton() }
            Spacer(minLength: 8)
            trailing
        }
        .padding(.horizontal, 4)
        .padding(.bottom, Theme.headingGap)
    }
}

extension SectionTitle where Trailing == EmptyView {
    init(_ title: LocalizedStringKey) { self.init(title: title) { EmptyView() } }
}

extension View {
    /// For a headed section in a stack spaced by `Theme.gap`: makes the gap above it `Theme.sectionGap`
    func headedSection(_ on: Bool = true) -> some View { padding(.top, on ? Theme.sectionGap - Theme.gap : 0) }
}

/// Fill flash on press, like the web rows' `active:bg-fill`.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .background(configuration.isPressed ? Theme.fill : Color.clear)
    }
}

struct Chevron: View {
    var double = false
    var body: some View {
        Image(systemName: double ? "chevron.forward.2" : "chevron.right")
            .font(.app(size: 13, weight: .semibold))
            .foregroundStyle(Theme.secondary.opacity(0.6))
            .frame(width: 16)
    }
}

/// Kinds of transport as small glyphs (the web uses BKK pictograms).
extension LineCategory {
    /// The official BKK pictogram (asset catalog, vector, template: tinted with `tint`).
    var asset: String {
        switch self {
        case .metro: return "mode_metro"
        case .tram: return "mode_tram"
        case .trolleybus: return "mode_trolleybus"
        case .bus: return "mode_bus"
        case .night: return "mode_night"
        case .boat: return "mode_boat"
        case .hev: return "mode_hev"
        case .train: return "mode_tram" // BKK has no train pictogram: its tram one, in the train blue
        case .regional: return "mode_bus"
        case .other: return "mode_other"
        }
    }

    /// The pictogram colour as hex (chip fallback).
    var tintHex: String {
        switch self {
        case .metro, .night, .hev: return "#000000"
        case .tram: return "#e8b800"
        case .trolleybus: return "#e41f18"
        case .bus: return "#009EE3"
        case .boat: return "#2b5ba8"
        case .train: return "#1C4281"
        case .regional: return "#F6AC00"
        case .other: return "#7a6a58"
        }
    }

    var tint: Color {
        switch self {
        // HÉV is white in BKK's set: white in dark mode, black in light (white would vanish on a light card)
        case .metro, .night, .hev: return .primary
        case .tram: return Color(hex: "#e8b800")
        case .trolleybus: return Color(hex: "#e41f18")
        case .bus: return Color(hex: "#009EE3")
        case .boat: return Color(hex: "#2b5ba8")
        case .train: return Color(hex: "#1C4281")
        case .regional: return Color(hex: "#F6AC00")
        case .other: return Color(hex: "#7a6a58")
        }
    }
}

/// A mode pictogram at the web's size (20 pt in rows).
struct ModeIcon: View {
    let category: LineCategory
    var size: CGFloat = 20
    /// A flat colour instead of the category's own (for icons sitting on a coloured fill).
    var flat: Color?
    var body: some View {
        Image(category.asset).renderingMode(.template).resizable().scaledToFit()
            .frame(width: size, height: size).foregroundStyle(flat ?? category.tint)
    }
}
