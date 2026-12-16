//
//  RollingText.swift
//  timetable
//
//  A number whose changed digits roll, for what changes every second. SwiftUI's `.numericText` draws each frame on the main
//  thread (half of a busy stop page's work, 2026-12-16); here Core Animation moves ready-drawn digits, outside the app's process.
//

import SwiftUI

struct RollingText: UIViewRepresentable {
    let value: String
    var size: CGFloat
    var weight: UIFont.Weight = .regular
    var color: Color = .primary
    /// Counting down the new digit comes from above, counting up from below
    var down = true
    var animated = true

    func makeUIView(context: Context) -> RollingLabel { RollingLabel() }

    func updateUIView(_ v: RollingLabel, context: Context) {
        v.set(value, size: size, weight: weight, color: UIColor(color), down: down, animated: animated && !UIAccessibility.isReduceMotionEnabled)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: RollingLabel, context: Context) -> CGSize? { uiView.intrinsicContentSize }
}

final class RollingLabel: UIView {
    /// One per character, the last one first: "9s" becoming "10s" keeps its "s" where it is
    private var cells: [UILabel] = []
    private var value = "", size: CGFloat = 0, weight = UIFont.Weight.regular, color = UIColor.label
    private var font = UIFont.systemFont(ofSize: 13)

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = true
        accessibilityTraits = .staticText
    }
    required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: CGSize {
        CGSize(width: ceil(cells.reduce(0) { $0 + $1.bounds.width }), height: ceil(font.lineHeight))
    }

    func set(_ value: String, size: CGFloat, weight: UIFont.Weight, color: UIColor, down: Bool, animated: Bool) {
        if size != self.size || weight != self.weight {
            (self.size, self.weight) = (size, weight)
            font = .monospacedDigitSystemFont(ofSize: size, weight: weight)
            cells.forEach { $0.removeFromSuperview() }
            cells = []
            self.value = ""
        }
        if color != self.color { self.color = color; cells.forEach { $0.textColor = color } }
        guard value != self.value else { return }
        let roll = animated && !self.value.isEmpty && window != nil
        self.value = value
        accessibilityLabel = value
        let chars = value.reversed().map(String.init)
        let step = font.lineHeight * (down ? -0.6 : 0.6)
        for i in 0..<max(chars.count, cells.count) {
            let old = i < cells.count ? cells[i] : nil
            let new = i < chars.count ? chars[i] : nil
            if old?.text == new { continue }
            if let old {
                if roll { leave(old, to: -step) } else { old.removeFromSuperview() }
            }
            guard let new else { continue }
            let label = UILabel()
            label.font = font; label.textColor = color; label.text = new; label.isAccessibilityElement = false
            label.sizeToFit()
            addSubview(label)
            if i < cells.count { cells[i] = label } else { cells.append(label) }
            if roll { Self.run(label.layer, y: (step, 0), opacity: (0, 1)) }
        }
        if cells.count > chars.count { cells.removeLast(cells.count - chars.count) }
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    private func leave(_ label: UILabel, to y: CGFloat) {
        CATransaction.begin()
        CATransaction.setCompletionBlock { label.removeFromSuperview() }
        label.layer.opacity = 0
        Self.run(label.layer, y: (0, y), opacity: (1, 0))
        CATransaction.commit()
    }

    private static func run(_ layer: CALayer, y: (CGFloat, CGFloat), opacity: (Float, Float)) {
        let move = CABasicAnimation(keyPath: "transform.translation.y")
        move.fromValue = y.0; move.toValue = y.1
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = opacity.0; fade.toValue = opacity.1
        let both = CAAnimationGroup()
        both.animations = [move, fade]
        both.duration = 0.35
        both.timingFunction = CAMediaTimingFunction(controlPoints: 0.3, 0, 0.1, 1)
        layer.add(both, forKey: "roll")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        var x = bounds.maxX
        for c in cells {
            x -= c.bounds.width
            c.center = CGPoint(x: x + c.bounds.width / 2, y: bounds.midY)
        }
    }
}
