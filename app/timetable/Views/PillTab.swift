//
//  PillTab.swift
//  timetable
//
//  The tabs of a sheet: pills side by side, sharing the width, the picked one in the accent colour (web: Segmented.tsx).
//

import SwiftUI

struct PillTab: View {
    let title: String
    let on: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.system(size: 15, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
                .foregroundStyle(on ? Color.white : Color.primary)
                .frame(maxWidth: .infinity).padding(.horizontal, 8).padding(.vertical, 10)
                .background(on ? Theme.accent : Theme.fill, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
