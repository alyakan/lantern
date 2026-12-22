import LanternTweaks
import SwiftUI

/// How what sits over the message box moves: the ask cards arriving, leaving and stacking, and the checklist opening out of its
/// line. Every spring is a knob (LanternTweaks) so it can be tuned on a running Debug build; the values are the ones that were
/// kept. In any other build a knob is its default. Reduce Motion gets a short cross-fade and nothing travels.
///
/// Calm, as the rest of Lantern: a little give, never a wobble.
@MainActor
enum ThreadsMotion {
    /// A card arriving, and the cards behind it moving up when the one in front goes.
    static func card(reduced: Bool) -> Animation {
        reduced ? fade : .spring(duration: Tweaks.number("Ask card duration", default: 0.42, in: 0.2...0.9), bounce: Tweaks.number("Ask card bounce", default: 0.12, in: 0...0.5))
    }

    /// Going through the stack (a swipe, or Next): the front card leaves and the next one comes forward.
    static func stack(reduced: Bool) -> Animation {
        reduced ? fade : .spring(duration: Tweaks.number("Stack duration", default: 0.38, in: 0.2...0.9), bounce: Tweaks.number("Stack bounce", default: 0.1, in: 0...0.5))
    }

    /// The checklist opening out of its line and folding back into it.
    static func plan(reduced: Bool) -> Animation {
        reduced ? fade : .spring(duration: Tweaks.number("Checklist duration", default: 0.42, in: 0.2...0.9), bounce: Tweaks.number("Checklist bounce", default: 0.08, in: 0...0.5))
    }

    /// How far a card behind sits below the one in front, and how much narrower each is.
    static var peek: CGFloat { Tweaks.number("Stack peek", default: 7, in: 3...14) }
    static var shrink: CGFloat { Tweaks.number("Stack shrink", default: 0.05, in: 0.02...0.1) }

    /// What Reduce Motion gets in place of any move: the same change, softly.
    static let fade: Animation = .easeInOut(duration: 0.2)
}
