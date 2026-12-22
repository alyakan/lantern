import SwiftUI

/// How what sits over the message box moves: the ask cards arriving, leaving and stacking, and the checklist opening out of its
/// line. Calm, as the rest of Lantern: a little give at the end, never a wobble. Reduce Motion gets a short cross-fade and nothing
/// travels.
enum ThreadsMotion {
    /// A card arriving, and the cards behind it moving up when the one in front goes.
    static func card(reduced: Bool) -> Animation {
        reduced ? fade : .spring(duration: 0.42, bounce: 0.12)
    }

    /// Going through the stack (a swipe, or Next): the front card leaves and the next one comes forward.
    static func stack(reduced: Bool) -> Animation {
        reduced ? fade : .spring(duration: 0.38, bounce: 0.1)
    }

    /// The checklist opening out of its line and folding back into it.
    static func plan(reduced: Bool) -> Animation {
        reduced ? fade : .spring(duration: 0.42, bounce: 0.08)
    }

    /// How far a card behind sits below the one in front, and how much narrower each is.
    static let peek: CGFloat = 7
    static let shrink: CGFloat = 0.05

    /// What Reduce Motion gets in place of any move: the same change, softly.
    static let fade: Animation = .easeInOut(duration: 0.2)
}
