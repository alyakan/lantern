import LanternProtocol
import LanternSync

// A chat this phone asked the Mac to start, before the Mac lists it: its row on Home, and its page, which becomes the chat itself
// once the Mac has made it (StartingChat.tsx and StartRow in HomeScreen.tsx).

/// Its row's title: the first line of its words; else "Photos" when it is only photos; else "New chat".
public func startTitle(_ start: ChatStart) -> String {
    let line = start.text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
    return line ?? (start.thumbs.isEmpty ? "New chat" : "Photos")
}

/// How it goes, in a line.
public func startHow(_ start: ChatStart) -> String {
    if let problem = start.problem { return "Not sent: \(problem)" }
    return start.slot != nil ? "Sending your message…" : "Starting on your Mac…"
}

private let startPrefix = "start:"

/// What Home's list selects to open a start's page (a chat is selected by its slot).
public func startTag(_ id: String) -> String { startPrefix + id }

/// The start a selection opens, or nil for a chat (or nothing).
public func startIdOf(_ open: String?) -> String? {
    guard let open, open.hasPrefix(startPrefix) else { return nil }
    return String(open.dropFirst(startPrefix.count))
}

/// What is open once the starts change: a start's page becomes its chat when the Mac has made it, and closes when it was let go.
public func openAfterStarts(_ open: String?, _ starts: [ChatStart]) -> String? {
    guard let id = startIdOf(open) else { return open }
    guard let start = starts.first(where: { $0.id == id }) else { return nil }
    return start.slot ?? open
}

/// The chat an iPad reopens at launch: the saved slot, only while the Mac still lists that chat.
public func chatToReopen(saved: String?, chats: [RemoteChat]) -> String? {
    guard let saved, !saved.isEmpty else { return nil }
    guard chats.contains(where: { $0.slot == saved }) else { return nil }
    return saved
}
