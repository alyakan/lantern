import SwiftUI
import UIKit

/// Says who is on screen, by whether this part of it is in a window: a chat is followed exactly as long as it is there.
///
/// `onAppear` and `onDisappear` can't be trusted with that. On a phone, when a chat is opened again after going back to the list
/// it came from, SwiftUI calls `onDisappear` right after `onAppear` for a screen that then stays up: the chat being read was let
/// go of, the Mac sent nothing more of it, and only opening it again brought it up to date, once.
struct WhileInWindow: UIViewRepresentable {
    /// What is shown here. Another one in the same place says the one before has left and this one has come.
    let id: String
    let came: (String) -> Void
    let left: (String) -> Void

    func makeUIView(context _: Context) -> Probe {
        Probe()
    }

    func updateUIView(_ probe: Probe, context _: Context) {
        probe.show(id, came: came, left: left)
    }

    static func dismantleUIView(_ probe: Probe, coordinator _: Void) {
        probe.drop()
    }

    final class Probe: UIView {
        private var shown: String?
        /// The one `came` was last told of, and not yet `left`.
        private var told: String?
        private var came: (String) -> Void = { _ in }
        private var left: (String) -> Void = { _ in }

        init() {
            super.init(frame: .zero)
            isUserInteractionEnabled = false
            isAccessibilityElement = false
        }

        @available(*, unavailable)
        required init?(coder _: NSCoder) { nil }

        func show(_ id: String, came: @escaping (String) -> Void, left: @escaping (String) -> Void) {
            self.came = came
            self.left = left
            guard shown != id else { return }
            shown = id
            settle()
        }

        func drop() {
            shown = nil
            settle()
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            settle()
        }

        /// A turn later: this is called while the screen is being built or laid out, when what it reads must not change. A screen
        /// moved out and back within that turn says nothing.
        private func settle() {
            Task { @MainActor in self.tell() }
        }

        private func tell() {
            let now = window == nil ? nil : shown
            guard now != told else { return }
            if let told { left(told) }
            told = now
            if let now { came(now) }
        }
    }
}
