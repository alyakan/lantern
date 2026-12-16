import LanternStore
import Testing

@MainActor
@Suite("What was typed in a chat and not sent")
struct DraftsTests {
    @Test func aDraftIsKeptWhereTheReactNativeAppKeptIt() {
        let secrets = MemorySecrets()
        let drafts = Drafts(store: secrets)
        drafts.save("chat-1", "Half a thought")
        #expect(secrets.values["lantern.draft.chat-1"] == "Half a thought")
        #expect(secrets.values["lantern.drafts-index"] == #"["chat-1"]"#)
        #expect(Drafts(store: secrets).load("chat-1") == "Half a thought")
    }

    @Test func aDraftFromTheReactNativeAppIsFoundWithAnOddSlotName() {
        let secrets = MemorySecrets()
        try? secrets.set("Was typed before", for: "lantern.draft.a_b_c")
        #expect(Drafts(store: secrets).load("a/b c") == "Was typed before")
    }

    @Test func anEmptyBoxOrATerminalCommandForgetsTheDraft() {
        let secrets = MemorySecrets()
        let drafts = Drafts(store: secrets)
        drafts.save("c", "Something")
        drafts.save("c", "   ")
        #expect(secrets.values["lantern.draft.c"] == nil)
        #expect(drafts.load("c") == "")
        drafts.save("c", "!export TOKEN=secret")
        #expect(secrets.values["lantern.draft.c"] == nil)
        #expect(drafts.load("c") == "")
    }

    @Test func onlyTheNewest12ChatsKeepADraftAndADraftIsAtMost4000Characters() {
        let secrets = MemorySecrets()
        let drafts = Drafts(store: secrets)
        for i in 0 ..< 14 { drafts.save("s\(i)", "draft \(i)") }
        #expect(secrets.values["lantern.draft.s0"] == nil)
        #expect(secrets.values["lantern.draft.s1"] == nil)
        #expect(drafts.load("s0") == "")
        #expect(drafts.load("s13") == "draft 13")
        drafts.save("long", String(repeating: "a", count: 5000))
        #expect(drafts.load("long").count == 4000)
    }

    @Test func photosAttachedAreHeldPerChatWhileTheAppRuns() {
        let drafts = Drafts(store: MemorySecrets())
        let photo = PickedImage(id: "p1", uri: "file:///p1.jpg", data: "QUJD", mediaType: "image/jpeg", width: 10, height: 10)
        drafts.setPhotos("c", [photo])
        #expect(drafts.photos("c") == [photo])
        #expect(drafts.photos("other").isEmpty)
        drafts.setPhotos("c", [])
        #expect(drafts.photos("c").isEmpty)
    }

    @Test func pastedTextIsHeldPerChatWhileTheAppRuns() {
        let drafts = Drafts(store: MemorySecrets())
        drafts.setHeld("c", ["A long paste", "Another"])
        #expect(drafts.held("c") == ["A long paste", "Another"])
        #expect(drafts.held("other").isEmpty)
        drafts.setHeld("c", [])
        #expect(drafts.held("c").isEmpty)
    }

    @Test func forgettingDropsEveryDraft() {
        let secrets = MemorySecrets()
        let drafts = Drafts(store: secrets)
        drafts.save("a", "one")
        drafts.save("b", "two")
        drafts.setHeld("a", ["A paste"])
        drafts.forget()
        #expect(drafts.load("a") == "")
        #expect(drafts.held("a").isEmpty)
        #expect(secrets.values.keys.filter { $0.hasPrefix("lantern.draft") }.isEmpty)
    }
}
