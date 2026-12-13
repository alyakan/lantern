import LanternSync
import LanternView
import Testing

private func start(_ id: String = "s1", text: String = "Fix the login", thumbs: [String] = [], slot: String? = nil, problem: String? = nil) -> ChatStart {
    ChatStart(id: id, project: "/a/lantern", projectName: "lantern", text: text, thumbs: thumbs, at: 0, slot: slot, problem: problem)
}

@Suite("A chat being started from the phone")
struct StartsTests {
    @Test func itsRowIsNamedByItsFirstWords() {
        #expect(startTitle(start(text: "\n  Fix the login  \nand the header")) == "Fix the login")
        #expect(startTitle(start(text: "", thumbs: ["file:///a.jpg"])) == "Photos")
        #expect(startTitle(start(text: " ")) == "New chat")
    }

    @Test func itSaysHowItGoes() {
        #expect(startHow(start()) == "Starting on your Mac…")
        #expect(startHow(start(slot: "b")) == "Sending your message…")
        #expect(startHow(start(problem: "Your Mac didn't start the chat.")) == "Not sent: Your Mac didn't start the chat.")
    }

    @Test func itsPageIsOpenedByATagOfItsOwn() {
        #expect(startIdOf(startTag("s1")) == "s1")
        #expect(startIdOf("b") == nil)
        #expect(startIdOf(nil) == nil)
    }

    @Test func itsPageBecomesItsChatOnceTheMacHasMadeIt() {
        #expect(openAfterStarts(startTag("s1"), [start()]) == startTag("s1"))
        #expect(openAfterStarts(startTag("s1"), [start(slot: "b")]) == "b")
        // Let go (Discard, or Edit message): nothing is open.
        #expect(openAfterStarts(startTag("s1"), []) == nil)
        // A chat that is open stays open, whatever the starts do.
        #expect(openAfterStarts("c", []) == "c")
        #expect(openAfterStarts(nil, [start(slot: "b")]) == nil)
    }
}
