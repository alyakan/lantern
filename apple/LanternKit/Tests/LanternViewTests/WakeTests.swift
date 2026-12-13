import LanternView
import Testing

@Suite("Waking an asleep chat")
struct WakeTests {
    /// The Mac taking the wake isn't the chat being awake: "Waking…" holds until it is, or until a while has passed (it didn't
    /// wake, so the button comes back to try again), as in the React Native app.
    @Test func wakingHoldsUntilTheChatIsAwakeOrTheWaitRunsOut() {
        #expect(!isWaking(since: nil, asleep: true, now: 1000))
        #expect(isWaking(since: 1000, asleep: true, now: 1000 + 19_999))
        #expect(!isWaking(since: 1000, asleep: true, now: 1000 + 20_000))
        #expect(!isWaking(since: 1000, asleep: false, now: 1001))
    }

    @Test func theButtonSaysWhatItIsDoing() {
        #expect(wakeLabel(waking: false) == "Wake this chat")
        #expect(wakeLabel(waking: true) == "Waking…")
    }
}
