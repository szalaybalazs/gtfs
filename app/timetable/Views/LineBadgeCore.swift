//
//  LineBadgeCore.swift
//  timetable
//
//  The line badge itself, shared with the widgets (the rest of LineBadge.swift needs Flow and AppSettings).
//

import SwiftUI
import UIKit

/// The phone's text size (T-72). The app's texts ask for a size in points as the web does, which alone would ignore the setting:
/// `Font.app` and `TextScale.factor` grow them with it, up to the largest ordinary size (the accessibility sizes above it
/// stop there). The widgets keep their sizes: their room is fixed.
enum TextScale {
    private static let widget = Bundle.main.bundlePath.hasSuffix(".appex")
    /// 1 at the phone's default text size, about 1.35 at the largest ordinary one
    static var factor: CGFloat { widget ? 1 : min(UIFontMetrics.default.scaledValue(for: 100) / 100, 1.36) }
}

extension Font {
    /// The system font at this size, grown with the phone's text size
    static func app(size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default) -> Font {
        .system(size: size * TextScale.factor, weight: weight, design: design)
    }
}

/// A badge's rounded rectangle at any size: corners 5/24 of its height (BKK's), so a tile or skeleton keeps the badge's look
struct BadgeShape: Shape {
    func path(in rect: CGRect) -> Path {
        RoundedRectangle(cornerRadius: rect.height * 5 / 24, style: .continuous).path(in: rect)
    }
}

/// Line badge with BKK's proportions (web/src/components/RouteBadge.tsx): a 2s x s rounded rectangle, s = 24 (32 large).
struct LineBadge: View {
    let line: LineRef
    var large = false
    /// Kept for callers that used the old compact style; the badge now has one shape.
    var small = false
    /// Hug the label (min 1.25 s wide) instead of the fixed 2:1 width, for dense rows.
    var fit = false
    /// Fully round ends: beside the round ends of the journey bar and the Dynamic Island, nowhere else
    var pill = false
    /// It stands on the pure black behind the cards or on a widget: a black line's gets a thin border there (not in the Dynamic Island: owner, 2026-12-25)
    var onBlack = false

    var body: some View {
        // (grows with the text, which so stays in its middle)
        let s: CGFloat = (large ? 32 : 24) * TextScale.factor
        let name = line.shortName ?? line.routeId
        // BKK marks Christmas-season lines with a snowflake character in the name; shown as the snow icon instead
        let snow = name.contains { "\u{2744}\u{2745}\u{2746}".contains($0) }
        let label = snow ? name.filter { !"\u{2744}\u{2745}\u{2746}".contains($0) }.trimmingCharacters(in: .whitespaces) : name
        // Shrink long labels so they fit the 2s width
        let base = s * 0.58
        // A long name (133E + snow) keeps its full size and the badge grows wider instead of shrinking the text
        let long = label.count + (snow ? 1 : 0) >= 5
        let wide = fit || long
        let size = wide ? base : min(base, s * 1.75 / (CGFloat(max(label.count, 1)) * 0.62))
        HStack(spacing: size * 0.1) {
            Text(label)
                .font(.system(size: size, weight: .bold))
                .monospacedDigit()
                .tracking(label.count > 3 ? -size * 0.02 : 0)
                .lineLimit(1)
            if snow { Image("snow").resizable().scaledToFit().frame(width: size * 0.95, height: size * 0.95) }
        }
            .foregroundStyle(Color(hex: line.textColor ?? "#ffffff"))
            .padding(.horizontal, wide ? s * 0.25 : 0)
            .frame(width: wide ? nil : s * 2, height: s)
            .frame(minWidth: fit ? s * 1.25 : long ? s * 2 : nil)
            .fixedSize()
            .background(Color(hex: line.color ?? "#000000"))
            .clipShape(RoundedRectangle(cornerRadius: pill ? s / 2 : 5 * s / 24, style: .continuous))
            .overlay { if onBlack { RoundedRectangle(cornerRadius: pill ? s / 2 : 5 * s / 24, style: .continuous).strokeBorder(Color.lineEdge(line.color), lineWidth: 1) } }
    }

    /// How wide the standard badge of a line is (the same rules as `body`), to know how many fit on a row
    static func width(_ line: LineRef) -> CGFloat {
        let s: CGFloat = 24 * TextScale.factor, size = s * 0.58, flakes = "\u{2744}\u{2745}\u{2746}"
        let name = line.shortName ?? line.routeId
        let snow = name.contains { flakes.contains($0) }
        let label = snow ? name.filter { !flakes.contains($0) }.trimmingCharacters(in: .whitespaces) : name
        guard label.count + (snow ? 1 : 0) >= 5 else { return s * 2 }
        let text = (label as NSString).size(withAttributes: [.font: UIFont.monospacedDigitSystemFont(ofSize: size, weight: .bold), .kern: label.count > 3 ? -size * 0.02 : 0]).width
        return max(s * 2, ceil(text) + (snow ? size * 1.05 : 0) + s * 0.5)
    }
}

/// A line name as text with BKK's snowflake character drawn as the snow icon (for tiles and small stop badges).
struct LineLabel: View {
    let name: String
    let size: CGFloat
    /// The name without its snowflake, and whether it has one
    static func parts(_ name: String) -> (label: String, snow: Bool) {
        let flakes = "\u{2744}\u{2745}\u{2746}"
        let snow = name.contains { flakes.contains($0) }
        return (snow ? name.filter { !flakes.contains($0) }.trimmingCharacters(in: .whitespaces) : name, snow)
    }
    var body: some View {
        let (label, snow) = Self.parts(name)
        HStack(spacing: size * 0.1) {
            Text(label).font(.app(size: size, weight: .bold)).lineLimit(1)
            if snow { Image("snow").resizable().scaledToFit().frame(width: size * 0.95 * TextScale.factor, height: size * 0.95 * TextScale.factor) }
        }
    }
}
