//
//  Color.swift
//  timetable
//
//  Created by Balázs Szalay on 2025. 02. 08..
//

import Foundation
import SwiftUI
import UIKit

extension Color {
    init(hex: String) {
        let hex = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: hex).scanHexInt64(&int)
        let a, r, g, b: UInt64
        switch hex.count {
        case 3: // RGB (12-bit)
            (a, r, g, b) = (255, (int >> 8) * 17, (int >> 4 & 0xF) * 17, (int & 0xF) * 17)
        case 6: // RGB (24-bit)
            (a, r, g, b) = (255, int >> 16, int >> 8 & 0xFF, int & 0xFF)
        case 8: // ARGB (32-bit)
            (a, r, g, b) = (int >> 24, int >> 16 & 0xFF, int >> 8 & 0xFF, int & 0xFF)
        default:
            (a, r, g, b) = (255, 0, 0, 0)
        }
        self.init(
            .sRGB,
            red: Double(r) / 255,
            green: Double(g) / 255,
            blue:  Double(b) / 255,
            opacity: Double(a) / 255
        )
    }
}

/// What is wrong with a journey, as a word on a solid chip: white on red, black on amber. Here because the app and the lock
/// screen's Live Activity both draw it; coloured text on the translucent card couldn't be read (owner, 2026-12-18).
struct TroubleChip: View {
    static let red = Color(hex: "#dc2626"), amber = Color(hex: "#f59e0b")

    let word: String
    let risky: Bool
    var size: CGFloat = 12

    var body: some View {
        Text(word).font(.system(size: size, weight: .semibold)).foregroundStyle(risky ? Color.black : Color.white).lineLimit(1)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .background(risky ? Self.amber : Self.red, in: Capsule())
    }
}

extension Color {
    /// The night buses' colour, or nearly: not seen on a dark background without `lineEdge`
    static func nearBlack(_ hex: String) -> Bool {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(Color(hex: hex)).getRed(&r, green: &g, blue: &b, alpha: &a)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.12
    }

    /// The thin border that shows a nearly black line in dark mode; its colour is never changed (owner, 2026-12-23). Clear for every other
    static func lineEdge(_ hex: String?) -> Color {
        guard nearBlack(hex ?? "#000000") else { return .clear }
        return Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.45) : .clear })
    }

    /// What is inside a line's rings and behind its pictogram: the card's colour, white where the line is black on dark
    static func lineInside(_ hex: String?, card: Color) -> Color {
        guard nearBlack(hex ?? "#000000") else { return card }
        return Color(UIColor { $0.userInterfaceStyle == .dark ? .white : UIColor(card).resolvedColor(with: $0) })
    }

    /// On a map, where a line has no border: a nearly black one is a grey in dark mode
    static func mapLine(_ hex: String) -> Color {
        let own = UIColor(Color(hex: hex))
        return nearBlack(hex) ? Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.34, alpha: 1) : own }) : Color(own)
    }
}
