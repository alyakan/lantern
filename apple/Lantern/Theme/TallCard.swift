import SwiftUI
import UIKit

/// A sheet an iPad draws as a tall card of a readable width, not the short form card nor the whole-screen page (a row of text
/// stretched over 1500 points is hard to follow). Its height is most of the window's; its content scrolls inside.
struct TallCard: PresentationSizing {
    var width: CGFloat = 680
    /// No taller than this, for a page of a few large words: more is empty card.
    var tallest: CGFloat = .infinity

    func proposedSize(for root: PresentationSizingRoot, context: PresentationSizingContext) -> ProposedViewSize {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first { $0.isKeyWindow } }.first
        let size = window?.bounds.size ?? CGSize(width: 820, height: 1180)
        return ProposedViewSize(width: min(width, size.width), height: min(tallest, size.height * 0.88))
    }
}
