import SwiftUI

extension View {
    /// For a scroll view whose card ends in the buttons for what is being typed in it: while `on`, goes to the foot (or
    /// `offset` points down), and goes there again when the room for it (`limit`) changes, as when the keyboard comes up, or
    /// when the typing moves to another `field`. It also follows what is in it (`content`) while the cursor is `atEnd`, as
    /// when the note grows a line; a line put in above the end leaves the card where it is, with the cursor. A card that fits
    /// doesn't move.
    func keepingFootInView(_ on: Bool, field: Int = 0, atEnd: Bool = true, offset: CGFloat? = nil, content: CGFloat, limit: CGFloat?) -> some View {
        modifier(FootInView(on: on, field: field, atEnd: atEnd, offset: offset, content: content, limit: limit))
    }
}

extension Optional where Wrapped == TextSelection {
    /// Whether the cursor is at the end of `text` (true until it has been put anywhere).
    func atEnd(of text: String) -> Bool {
        guard case .selection(let range)? = self?.indices else { return true }
        return range.upperBound >= text.endIndex
    }
}

/// Whether a change to typed words was at their end, for a field that isn't asked where its cursor is: words added to or
/// taken off the end, or the last word put right. A change higher up leaves the last character as it was.
func changedAtEnd(from old: String, to new: String) -> Bool {
    new.hasPrefix(old) || old.hasPrefix(new) || old.last != new.last
}

private struct FootInView: ViewModifier {
    let on: Bool
    let field: Int
    let atEnd: Bool
    let offset: CGFloat?
    let content: CGFloat
    let limit: CGFloat?
    @State private var position = ScrollPosition(edge: .top)

    func body(content view: Content) -> some View {
        view
            .scrollPosition($position)
            .onChange(of: [on ? 1 : 0, CGFloat(field), limit ?? 0], initial: true) { go() }
            .onChange(of: content) { if atEnd { go() } }
    }

    private func go() {
        guard on else { return }
        if let offset {
            position.scrollTo(y: offset)
        } else {
            position.scrollTo(edge: .bottom)
        }
    }
}
