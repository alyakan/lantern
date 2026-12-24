import SwiftUI

extension View {
    /// For a scroll view whose card ends in the buttons for what is being typed in it: while `on`, goes to the foot, and goes
    /// there again whenever what is in it (`content` points tall) or the room for it (`limit`) changes, as when the keyboard
    /// comes up or the note grows a line. A card that fits doesn't move.
    func keepingFootInView(_ on: Bool, content: CGFloat, limit: CGFloat?) -> some View {
        modifier(FootInView(on: on, content: content, limit: limit))
    }
}

private struct FootInView: ViewModifier {
    let on: Bool
    let content: CGFloat
    let limit: CGFloat?
    @State private var position = ScrollPosition(edge: .top)

    func body(content view: Content) -> some View {
        view
            .scrollPosition($position)
            .onChange(of: [on ? 1 : 0, content, limit ?? 0], initial: true) {
                if on { position.scrollTo(edge: .bottom) }
            }
    }
}
