import SwiftUI

/// The chat that was opened, with a thread pushed on top of the chat that started it (see `threadStack`): a thread slides in
/// like any page, and Back (or the edge swipe) slides back to its chat instead of leaving for the chat list.
struct ChatStack: View {
    /// The chat at the bottom of the stack.
    let root: String
    /// Opens another chat in this one's place (the inbox in the bar picks one).
    let switchTo: (String) -> Void
    /// Opens New chat in a project.
    let startNew: (String?) -> Void
    @State private var path: [String]

    init(root: String, threads: [String], startNew: @escaping (String?) -> Void, switchTo: @escaping (String) -> Void) {
        self.root = root
        self.startNew = startNew
        self.switchTo = switchTo
        _path = State(initialValue: threads)
    }

    var body: some View {
        NavigationStack(path: $path) {
            screen(root)
                .navigationDestination(for: String.self) { screen($0) }
        }
    }

    private func screen(_ slot: String) -> some View {
        ChatScreen(slot: slot, switchTo: switchTo, openThread: { thread in
            // One level deep: a thread pushed from a thread replaces it rather than piling up.
            path = [thread]
        }, startNew: startNew)
    }
}
