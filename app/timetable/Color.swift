//
//  Color.swift
//  timetable
//
//  Created by Balázs Szalay on 2025. 02. 08..
//

import Foundation
import SwiftUI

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
