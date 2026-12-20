//
//  SheetControl.swift
//  timetable
//
//  The map sheet's height, read from and set on the system's own sheet (UISheetPresentationController).
//
//  Why not SwiftUI's `presentationDetents(_:selection:)`: its binding is a second copy of the height, and the two drift apart.
//  The system tells that binding only about drags, and on iOS 18 a sheet still settling from a flick can end somewhere else
//  when a page is pushed inside it, without a word: the binding then says "full" while the sheet sits low, until a later
//  redraw hands the stale value back and the sheet jumps. Here the sheet itself is the only record: we read it after every
//  layout and change it with `animateChanges`, which takes over an animation already running (Apple's documented way).
//

import SwiftUI
import UIKit

/// The presented sheet, once its content is on screen. Not view state: a height change redraws nothing by itself.
@MainActor
final class SheetControl {
    fileprivate(set) weak var sheet: UISheetPresentationController?
    /// Told once the sheet has come to rest at another height (by a drag or by us): `true` when it is at full height
    var onSettled: ((_ large: Bool) -> Void)?
    private var lastLarge: Bool?

    var isLarge: Bool { sheet?.selectedDetentIdentifier == .large }

    /// To full height, from wherever the sheet is (also from the middle of a flick)
    func raise() { select(.large) }

    /// To the lower height (the first detent that isn't full height)
    func lower() {
        guard let low = sheet?.detents.map(\.identifier).first(where: { $0 != .large }) else { return }
        select(low)
    }

    private func select(_ id: UISheetPresentationController.Detent.Identifier) {
        guard let sheet else { return }
        guard sheet.selectedDetentIdentifier != id || Self.moving(sheet) else { return }
        sheet.animateChanges { sheet.selectedDetentIdentifier = id }
    }

    /// Called after every layout of the sheet's content: the sheet is resized by drags, flicks and `animateChanges` alike
    fileprivate func laidOut() {
        guard let sheet else { return }
        let large = isLarge
        // At full height a drag may only lower the sheet. A hard flick down from there (about 4,400 pt/s, seen on the owner's
        // iPhone) otherwise starts closing it, the close is called off, and the sheet springs back to full: the flick did nothing.
        // Held as modal, the same flick lands on the low height; from there a swipe still closes it.
        if sheet.presentedViewController.isModalInPresentation != large { sheet.presentedViewController.isModalInPresentation = large }
        guard large != lastLarge else { return }
        lastLarge = large
        // What follows from the new height waits until the sheet is there: a redraw in its animation's frames is seen as a jump
        whenSettled(sheet) { [weak self] in
            guard let self, self.isLarge == large else { return }
            self.onSettled?(large)
        }
    }

    /// The sheet is still sliding (its view has animations on it)
    private static func moving(_ sheet: UISheetPresentationController) -> Bool {
        !(sheet.presentedView?.layer.animationKeys()?.isEmpty ?? true)
    }

    /// Runs `done` on the first screen frame on which the sheet isn't sliding any more
    private func whenSettled(_ sheet: UISheetPresentationController, _ done: @escaping () -> Void) {
        let waiter = SettleWaiter(sheet: sheet, done: done)
        waiter.start()
    }
}

/// Checks once a screen frame whether the sheet has stopped sliding (keeps itself alive through its display link)
@MainActor
private final class SettleWaiter: NSObject {
    private weak var sheet: UISheetPresentationController?
    private let done: () -> Void
    private var link: CADisplayLink?

    init(sheet: UISheetPresentationController, done: @escaping () -> Void) {
        self.sheet = sheet
        self.done = done
    }

    func start() {
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick() {
        guard let sheet, let view = sheet.presentedView else { return finish(run: false) }
        if view.layer.animationKeys()?.isEmpty ?? true { finish(run: true) }
    }

    private func finish(run: Bool) {
        link?.invalidate()
        link = nil
        if run { done() }
    }
}

/// An invisible view in the sheet's content: finds the sheet it is presented in, and reports each layout
struct SheetProbe: UIViewControllerRepresentable {
    let control: SheetControl

    func makeUIViewController(context: Context) -> ProbeController { ProbeController(control: control) }
    func updateUIViewController(_ controller: ProbeController, context: Context) {}

    final class ProbeController: UIViewController {
        let control: SheetControl
        init(control: SheetControl) {
            self.control = control
            super.init(nibName: nil, bundle: nil)
        }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override func loadView() {
            let v = UIView()
            v.isUserInteractionEnabled = false
            view = v
        }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            find()
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            if control.sheet == nil { find() }
            control.laidOut()
        }

        /// The nearest controller up the chain that is presented as a sheet
        private func find() {
            var c: UIViewController? = self
            while let current = c {
                if current.presentingViewController != nil, current.parent == nil, let s = current.sheetPresentationController {
                    control.sheet = s
                    return
                }
                c = current.parent
            }
        }
    }
}
