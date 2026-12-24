import SwiftUI

extension View {
    /// Reports the room this view is offered: a card docked over the message box may take all of it but a strip of the chat.
    ///
    /// The frame takes exactly what is offered, so the card's own height never counts as room. A chat under another
    /// screen is offered none, which isn't reported: its card would then be sized from itself again and again,
    /// keeping a processor core busy.
    func measuringRoom(_ room: @escaping (CGFloat) -> Void) -> some View {
        frame(minHeight: 0, maxHeight: .infinity, alignment: .bottom)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if $0 > 0 { room($0) } }
    }
}
