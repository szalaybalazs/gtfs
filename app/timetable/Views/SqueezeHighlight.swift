//
//  SqueezeHighlight.swift
//  timetable
//
//  The border of what is chosen: it closes in on its view from outside while the view gives a little, then both come to rest.
//  Purple for a choice or the vehicle you are on; red for a vehicle that won't be caught.
//

import SwiftUI

extension View {
    /// `radius`: the view's own corners. `gap`: room left between the view and the border (0: the border lies on its edge)
    func squeezeHighlight(_ on: Bool, color: Color = Theme.accent, radius: CGFloat = 16, gap: CGFloat = 0) -> some View {
        modifier(SqueezeHighlight(on: on, color: color, radius: radius, gap: gap))
    }
}

private struct SqueezeHighlight: ViewModifier {
    let on: Bool
    let color: Color
    let radius: CGFloat
    let gap: CGFloat
    /// Follows `on`, also when the view appears already chosen
    @State private var closed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private static let width: CGFloat = 2, reach: CGFloat = 7

    func body(content: Content) -> some View {
        let out = gap > 0 ? gap + Self.width : 0, away = closed || reduceMotion ? 0 : Self.reach
        content
            .keyframeAnimator(initialValue: 1.0, trigger: closed) { view, scale in
                view.scaleEffect(closed && !reduceMotion ? scale : 1)
            } keyframes: { _ in
                CubicKeyframe(0.97, duration: 0.14)
                SpringKeyframe(1, duration: 0.3, spring: .bouncy)
            }
            .overlay {
                RoundedRectangle(cornerRadius: radius + out + away, style: .continuous)
                    .strokeBorder(color, lineWidth: Self.width)
                    .padding(-(out + away))
                    .opacity(closed ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .onChange(of: on, initial: true) {
                withAnimation(reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 0.68)) { closed = on }
            }
    }
}
