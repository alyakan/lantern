import SwiftUI
import UIKit

extension View {
    /// A sheet's heights: half and full on an iPhone, where the half sheet is a drawer from the bottom. An iPad draws a sheet as a card
    /// in the middle of the screen, and its half height was a short card that cut its rows (and its button) off at rest, so there it
    /// opens at the card's full size. (The idiom, not the size class: inside the card the size class reads compact.)
    func halfOrFullSheet() -> some View {
        presentationDetents(UIDevice.current.userInterfaceIdiom == .pad ? [.large] : [.medium, .large])
    }
}

/// A sheet an iPad draws as a tall card of a readable width, not the short form card nor the whole-screen page (a row of text
/// stretched over 1500 points is hard to follow). Its height is most of the window's; its content scrolls inside.
struct TallCard: PresentationSizing {
    var width: CGFloat = 680

    func proposedSize(for root: PresentationSizingRoot, context: PresentationSizingContext) -> ProposedViewSize {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first { $0.isKeyWindow } }.first
        let size = window?.bounds.size ?? CGSize(width: 820, height: 1180)
        return ProposedViewSize(width: min(width, size.width), height: size.height * 0.88)
    }
}
