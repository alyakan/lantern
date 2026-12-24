import SwiftUI

extension View {
    /// Turned with the keyboard up, iOS tells SwiftUI a place for it from the other way round, and what sits over the keyboard
    /// is left stuck near the top of the screen. Put away and brought back, it is told the right one. On the view that owns
    /// `focus`; `down` is its value when nothing is being typed into.
    func keyboardAfterTurn<Value: Hashable>(_ focus: FocusState<Value>.Binding, down: Value) -> some View {
        modifier(KeyboardAfterTurn(focus: focus, down: down))
    }
}

private struct KeyboardAfterTurn<Value: Hashable>: ViewModifier {
    let focus: FocusState<Value>.Binding
    let down: Value
    @Environment(\.verticalSizeClass) private var verticalSize
    /// The field put away for a turn, until it is brought back.
    @State private var away: Value?
    @State private var back: Task<Void, Never>?

    func body(content: Content) -> some View {
        content.onChange(of: verticalSize) {
            // A second turn before it is back waits afresh, for the same field. A keyboard that was down stays down.
            guard let field = away ?? (focus.wrappedValue == down ? nil : focus.wrappedValue) else { return }
            back?.cancel()
            away = field
            focus.wrappedValue = down
            back = Task {
                // Once the turn is over: before that it is measured wrong again, and the words scroll away.
                try? await Task.sleep(for: .milliseconds(450))
                guard !Task.isCancelled else { return }
                away = nil
                // Another field tapped meanwhile keeps the keyboard.
                if focus.wrappedValue == down { focus.wrappedValue = field }
            }
        }
    }
}
