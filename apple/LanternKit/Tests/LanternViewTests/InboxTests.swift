import Foundation
import LanternProtocol
import LanternView
import Testing

private func j(_ text: String) -> JSONValue {
    try! JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
}

private func chat(_ slot: String, title: String? = "A chat", project: String? = "lantern", status: ChatStatus = .idle, activeAt: Int = 1000,
                  preview: String? = nil) -> RemoteChat {
    RemoteChat(activeAt: activeAt, lastSeq: 1, preview: preview, project: project, slot: slot, status: status, title: title)
}

private func wait(_ id: String, slot: String, at: Int, description: String = "Run the tests") -> Waiting {
    Waiting(at: at, input: j(#"{"command":"npm test","description":"\#(description)"}"#), requestId: id, slot: slot, toolName: "Bash")
}

@Suite("The inbox in a chat's bar")
struct InboxTests {
    let now = 100 * 60000

    @Test func listsWhatNeedsYouOldestFirstWithWhatItAsks() {
        let chats = [chat("a", title: "Release", status: .needsYou), chat("b", title: "Sync", project: "fuelfox", status: .needsYou)]
        let inbox = inboxOf(chats, waiting: [wait("p2", slot: "a", at: 9, description: "Push the tag"), wait("p1", slot: "b", at: 2)], now: now, open: nil)
        #expect(inbox.needsYou.map(\.slot) == ["b", "a"])
        #expect(inbox.needsYou[0].title == "Sync")
        #expect(inbox.needsYou[0].project == "fuelfox")
        #expect(inbox.needsYou[0].line == "Run the tests")
        #expect(inbox.needsYou[1].line == "Push the tag")
        #expect(inbox.count == 2)
    }

    @Test func aChatAskingSeveralThingsIsOneEntryThatSaysHowManyMore() {
        let inbox = inboxOf([chat("a", status: .needsYou)], waiting: [wait("p1", slot: "a", at: 1), wait("p2", slot: "a", at: 2), wait("p3", slot: "a", at: 3)],
                            now: now, open: nil)
        #expect(inbox.needsYou.count == 1)
        #expect(inbox.needsYou[0].line == "Run the tests · 2 more")
        #expect(inbox.count == 1)
    }

    @Test func aChatMarkedAsNeedingYouWithNothingInHandStillShows() {
        let inbox = inboxOf([chat("a", status: .needsYou)], waiting: [], now: now, open: nil)
        #expect(inbox.needsYou.map(\.line) == ["Waiting for you"])
    }

    @Test func listsWorkingChatsLongestAtItFirstWithWhatTheyDoAndHowLong() {
        let chats = [chat("a", title: "New", status: .working, activeAt: now - 2 * 60000, preview: "Writing Inbox.swift"),
                     chat("b", title: "Old", status: .working, activeAt: now - 30 * 60000), chat("c", status: .idle)]
        let inbox = inboxOf(chats, waiting: [], now: now, open: nil)
        #expect(inbox.working.map(\.slot) == ["b", "a"])
        #expect(inbox.working[1].line == "Writing Inbox.swift")
        #expect(inbox.working[0].line == "Working")
        #expect(inbox.working[1].when == "2 min")
        #expect(inbox.count == 0)
    }

    @Test func whenAChatStartedWorkingComesFromWhenThePhoneFirstSawIt() {
        let chats = [chat("a", status: .working, activeAt: now)]
        #expect(inboxOf(chats, waiting: [], now: now, workingSince: ["a": now - 10 * 60000], open: nil).working[0].when == "10 min")
    }

    @Test func aWorkingChatThatAsksIsListedOnlyUnderNeedsYou() {
        let inbox = inboxOf([chat("a", status: .working)], waiting: [wait("p1", slot: "a", at: 1)], now: now, open: nil)
        #expect(inbox.needsYou.map(\.slot) == ["a"])
        #expect(inbox.working.isEmpty)
    }

    @Test func leavesOutTheChatThatIsOpen() {
        let chats = [chat("a", status: .needsYou), chat("b", status: .working)]
        let inbox = inboxOf(chats, waiting: [wait("p1", slot: "a", at: 1)], now: now, open: "a")
        #expect(inbox.needsYou.isEmpty)
        #expect(inbox.working.map(\.slot) == ["b"])
        #expect(inbox.count == 0)
        #expect(!inbox.isEmpty)
        #expect(inboxOf(chats, waiting: [], now: now, open: "b").working.isEmpty)
    }

    @Test func aPromptForAChatThePhoneDoesNotListStillShowsByItsOwnTitle() {
        let w = Waiting(at: 1, chatTitle: "Elsewhere", input: j(#"{"command":"ls"}"#), requestId: "p", slot: "z", toolName: "Bash")
        let inbox = inboxOf([], waiting: [w], now: now, open: nil)
        #expect(inbox.needsYou.map(\.title) == ["Elsewhere"])
        #expect(inbox.needsYou[0].project.isEmpty)
    }

    @Test func aChatPausedAfterItsAutomaticTurnsNeedsYouWithContinue() {
        var paused = chat("a", title: "Coordinator")
        paused.autoPaused = true
        var working = chat("b", status: .working)
        working.autoPaused = true
        let inbox = inboxOf([paused, working, chat("c")], waiting: [], now: now, open: nil)
        #expect(inbox.needsYou.map(\.slot) == ["a"])
        #expect(inbox.needsYou[0].line == "Paused after 30 turns on its own.")
        #expect(inbox.needsYou[0].paused)
        #expect(!inbox.needsYou[0].line.lowercased().contains("held"))
        // Not in its own chat's inbox: the chat shows it over its box.
        #expect(inboxOf([paused], waiting: [], now: now, open: "a").needsYou.isEmpty)
    }

    @Test func theChatSaysItIsPausedOverItsBoxOnlyWhenTheMacCanContinueIt() {
        var paused = chat("a")
        paused.autoPaused = true
        #expect(autoPausedLine(paused, features: ["autoturns"]) == "Paused after 30 turns on its own. Continue?")
        #expect(autoPausedLine(paused, features: []) == nil)
        #expect(autoPausedLine(chat("a"), features: ["autoturns"]) == nil)
        var working = paused
        working.status = .working
        #expect(autoPausedLine(working, features: ["autoturns"]) == nil)
    }
}
