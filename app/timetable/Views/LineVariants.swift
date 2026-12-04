//
//  LineVariants.swift
//  timetable
//
//  Colour variants of a line's own colour, for telling lines apart in a shared timetable (minutes and badges).
//  The same algorithm as web/src/lib/lineVariants.ts, line by line, giving the same hex values: keep the two in step.
//  In OKLCH: spread mainly in lightness (survives colour-blindness), small hue shifts, gamut-mapped by lowering chroma,
//  at least 4.5:1 against the card in each theme. Checked numerically by web/scripts/check-line-variants.ts.
//

import SwiftUI
import UIKit

enum LineVariants {
    /// How many distinguishable variants one colour gives; more lines of one colour cycle (with a non-colour cue).
    static let count = 5
    private static let positions: [Double] = [0.5, 0, 1, 0.25, 0.75]
    private static let hueShift: [Double] = [0, -12, 12, -6, 6]
    private static let lightRange: (Double, Double) = (0.28, 0.56)
    private static let darkRange: (Double, Double) = (0.66, 0.94)
    /// The card backgrounds (secondarySystemGroupedBackground; web --color-surface).
    static let surfaceLight = "#FFFFFF", surfaceDark = "#1C1C1E"
    static let minContrast = 4.5

    typealias RGB = (Double, Double, Double)

    private static func toLinear(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
    private static func toGamma(_ c: Double) -> Double { c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055 }

    static func rgb(_ hex: String) -> RGB {
        var h = hex.replacingOccurrences(of: "#", with: "").trimmingCharacters(in: .whitespaces)
        if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
        guard h.count == 6, let v = Int(h, radix: 16) else { return (0, 0, 0) }
        return (Double((v >> 16) & 255) / 255, Double((v >> 8) & 255) / 255, Double(v & 255) / 255)
    }

    static func hex(_ c: RGB) -> String {
        func b(_ x: Double) -> Int { Int((min(1, max(0, x)) * 255).rounded(.toNearestOrAwayFromZero)) }
        return String(format: "#%02X%02X%02X", b(c.0), b(c.1), b(c.2))
    }

    static func oklab(_ c: RGB) -> RGB {
        let (lr, lg, lb) = (toLinear(c.0), toLinear(c.1), toLinear(c.2))
        let l = cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
        let m = cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
        let s = cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
        return (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
                1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
                0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)
    }

    private static func oklabToLinear(_ L: Double, _ a: Double, _ b: Double) -> RGB {
        func cube(_ x: Double) -> Double { x * x * x }
        let l = cube(L + 0.3963377774 * a + 0.2158037573 * b)
        let m = cube(L - 0.1055613458 * a - 0.0638541728 * b)
        let s = cube(L - 0.0894841775 * a - 1.291485548 * b)
        return (4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    }

    private static func inGamut(_ c: RGB) -> Bool {
        [c.0, c.1, c.2].allSatisfy { $0 >= -1e-7 && $0 <= 1 + 1e-7 }
    }

    /// OKLCH to sRGB, lowering chroma (keeping lightness and hue) until it fits.
    private static func oklch(_ L: Double, _ C: Double, _ hDeg: Double) -> RGB {
        let h = hDeg * Double.pi / 180
        func at(_ c: Double) -> RGB { oklabToLinear(L, c * cos(h), c * sin(h)) }
        var lin = at(C)
        if !inGamut(lin) {
            var lo = 0.0, hi = C
            for _ in 0..<24 {
                let mid = (lo + hi) / 2
                if inGamut(at(mid)) { lo = mid } else { hi = mid }
            }
            lin = at(lo)
        }
        return (toGamma(min(1, max(0, lin.0))), toGamma(min(1, max(0, lin.1))), toGamma(min(1, max(0, lin.2))))
    }

    static func luminance(_ c: RGB) -> Double { 0.2126 * toLinear(c.0) + 0.7152 * toLinear(c.1) + 0.0722 * toLinear(c.2) }
    static func contrast(_ a: RGB, _ b: RGB) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// The variants of one colour for one theme, as hex, index 0 first.
    static func variants(_ baseHex: String, dark: Bool) -> [String] {
        let (_, a0, b0) = oklab(rgb(baseHex))
        let c0 = hypot(a0, b0)
        // Greys (black, white, grey) have no hue to keep: plain grey steps
        let grey = c0 < 0.03
        let hue = grey ? 0 : atan2(b0, a0) * 180 / Double.pi
        let C = grey ? 0 : max(c0, 0.08)
        let (lo, hi) = dark ? darkRange : lightRange
        let bg = rgb(dark ? surfaceDark : surfaceLight)
        return positions.enumerated().map { i, p in
            var L = lo + (hi - lo) * p
            let h = hue + (grey ? 0 : hueShift[i])
            var c = oklch(L, C, h)
            // Keep readable on the card: step away from the background until 4.5:1 (as written, after rounding)
            var k = 0
            while k < 60 && contrast(rgb(hex(c)), bg) < minContrast {
                L += dark ? 0.005 : -0.005
                c = oklch(L, C, h)
                k += 1
            }
            return hex(c)
        }
    }

    /// Bases in a stable order: by their leading number, then as text (web: compareBases).
    static func ordered(_ a: String, _ b: String) -> Bool {
        let x = Int(a.prefix { $0.isASCII && $0.isNumber }) ?? Int.max
        let y = Int(b.prefix { $0.isASCII && $0.isNumber }) ?? Int.max
        if x != y { return x < y }
        return Array(a.utf16).lexicographicallyPrecedes(Array(b.utf16))
    }

    struct Variant: Equatable {
        let light: String
        let dark: String
        /// > 0 past `count` lines of one colour: shown with a non-colour cue as well.
        let cycle: Int
        /// Follows the app's light / dark appearance.
        var color: Color { Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(hex: dark)) : UIColor(Color(hex: light)) }) }
    }

    /// The timetable's own palette: 7 hues far apart, not taken from the lines' colours (BKK colours are too close to
    /// each other to tell apart as minute text). Each pair is (light, dark); every one is at least 4.5:1 on its card.
    static let palette: [(light: String, dark: String)] = [
        ("#0B5FD6", "#6BA6FF"), // blue
        ("#B45309", "#FFB04A"), // orange
        ("#1B7F3B", "#5BD17E"), // green
        ("#C62828", "#FF7A70"), // red
        ("#7B3FC4", "#C49BFF"), // purple
        ("#0E7490", "#4FD1E0"), // teal
        ("#BE185D", "#FF7EB6"), // pink
    ]

    /// A colour for each line of a timetable, keyed by base number (22 and 22A share one): palette colours in
    /// base-number order; past 7 lines they cycle (with a non-colour cue).
    static func forTimetable(_ lines: [LineRef]) -> [String: Variant] {
        var bases: [String] = []
        for l in lines {
            let base = timetableLineBase(l.shortName)
            if !bases.contains(base) { bases.append(base) }
        }
        var out: [String: Variant] = [:]
        for (i, base) in bases.sorted(by: ordered).enumerated() {
            let c = palette[i % palette.count]
            out[base] = Variant(light: c.light, dark: c.dark, cycle: i / palette.count)
        }
        return out
    }

    /// Black or white text on a variant used as a badge background, whichever contrasts more.
    static func textOn(_ hex: String) -> String {
        let c = rgb(hex)
        return contrast(c, (1, 1, 1)) >= contrast(c, (0, 0, 0)) ? "#FFFFFF" : "#000000"
    }
}
