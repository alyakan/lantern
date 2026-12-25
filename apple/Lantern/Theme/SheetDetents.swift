import SwiftUI
import UIKit

extension View {
    /// A sheet's heights: half and full on an iPhone, where the half sheet is a drawer from the bottom. An iPad draws a sheet as a card
    /// in the middle of the screen, and its half height was a short card that cut its rows (and its button) off at rest, so there it
    /// opens at the card's full size. (The idiom, not the size class: inside the card the size class reads compact.) `full` asks
    /// for full height on a phone too, for content that half a screen would slice.
    @ViewBuilder func halfOrFullSheet(full: Bool = false) -> some View {
        if UIDevice.current.userInterfaceIdiom == .pad {
            presentationDetents([.large]).presentationSizing(TallCard())
        } else {
            presentationDetents(full ? [.large] : [.medium, .large])
        }
    }
}
