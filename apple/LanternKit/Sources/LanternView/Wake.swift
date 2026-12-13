// An asleep chat (the Mac let its agent go to save memory) is woken from the phone: in place of the message box, a button that
// asks the Mac to wake it (mobile/src/screens/ChatScreen.tsx's WAKE_WAIT_MS and its "Waking…" effect).

/// How long "Waking…" waits for the chat to be awake before the button comes back.
public let wakeWaitMs = 20_000

/// Whether a wake asked for at `since` (ms) is still under way: until the chat is awake, or the wait has run out.
public func isWaking(since: Int?, asleep: Bool, now: Int) -> Bool {
    guard let since, asleep else { return false }
    return now - since < wakeWaitMs
}

public func wakeLabel(waking: Bool) -> String { waking ? "Waking…" : "Wake this chat" }
