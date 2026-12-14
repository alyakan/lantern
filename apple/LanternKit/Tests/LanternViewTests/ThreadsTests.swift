import LanternProtocol
import LanternSync
import LanternView
import Testing

private func chat(_ slot: String, title: String? = "A chat", status: ChatStatus = .idle, lead: String? = nil, role: String? = nil,
                  preview: String? = nil, activeAt: Int = 1000) -> RemoteChat {
    RemoteChat(activeAt: activeAt, lastSeq: 1, lead: lead, preview: preview, project: "lantern", role: role, slot: slot, status: status, title: title)
}

@Suite("A chat's threads, over its message box")
struct ThreadsTests {
    let now = 100 * 60000

    @Test func hasNoneForAChatWithoutThreadsNorForAThreadItself() {
        let list = [chat("main"), chat("w1", lead: "main"), chat("plain")]
        #expect(threadsOf(list, lead: "plain", now: now) == nil)
        #expect(threadsOf(list, lead: "w1", now: now) == nil)
        #expect(threadsOf(list, lead: "gone", now: now) == nil)
    }

    @Test func groupsThemAsTheMacDoesWaitingOnYouThenWorkingThenIdle() {
        let list = [
            chat("main", title: "Split it"),
            chat("w1", title: "Login form", status: .idle, lead: "main", preview: "Built the form."),
            chat("w2", title: "Sync layer", status: .needsYou, lead: "main"),
            chat("w3", title: "Insights", status: .working, lead: "main", preview: "Running the tests"),
            chat("w4", title: "Docs", status: .asleep, lead: "main"),
            chat("other", status: .needsYou),
        ]
        let t = threadsOf(list, lead: "main", now: now)!
        #expect(t.groups.map(\.title) == ["Waiting on you", "Working", "Idle"])
        #expect(t.groups.map { $0.rows.map(\.slot) } == [["w2"], ["w3"], ["w1", "w4"]])
        #expect(t.groups[1].rows[0].line == "Running the tests")
        #expect(t.groups[2].rows.map(\.label) == ["Done", "Asleep"])
        #expect(t.groups[0].rows[0].label == "Needs you")
        #expect(t.line == "4 threads · 1 needs you · 1 working")
        #expect(t.needsYou == 1)
    }

    @Test func leavesOutAGroupWithNothingInIt() {
        let t = threadsOf([chat("main"), chat("w1", status: .working, lead: "main")], lead: "main", now: now)!
        #expect(t.groups.map(\.title) == ["Working"])
        #expect(t.line == "1 thread · working")
    }

    @Test func namesAThreadByItsRoleWhenItHasOne() {
        let t = threadsOf([chat("main"), chat("w1", title: "reviewer-login", lead: "main", role: "Reviewer")], lead: "main", now: now)!
        #expect(t.groups[0].rows[0].title == "login")
        #expect(t.groups[0].rows[0].role == "Reviewer")
    }

    @Test func aThreadLinksBackToTheChatThatStartedItWhileThatChatIsOpen() {
        let list = [chat("main", title: "Build the login flow"), chat("w1", lead: "main"), chat("w2", lead: "closed")]
        #expect(threadParentOf(list, slot: "w1") == ThreadParent(slot: "main", title: "Build the login flow"))
        #expect(threadParentOf(list, slot: "w2") == nil)
        #expect(threadParentOf(list, slot: "main") == nil)
        #expect(threadParentOf([chat("main", title: nil), chat("w1", lead: "main")], slot: "w1")?.title == "New chat")
    }

    /// However a thread is opened (its chat's list, a notification, Needs you), it is on top of the chat that started it, so Back
    /// goes to that chat and not to the chat list.
    @Test func aThreadOpensOnTopOfTheChatThatStartedIt() {
        let list = [chat("main", title: "Build the login flow"), chat("w1", lead: "main"), chat("w2", lead: "closed"), chat("plain")]
        #expect(threadStack(open: "w1", chats: list) == ThreadStack(root: "main", threads: ["w1"]))
        #expect(threadStack(open: "main", chats: list) == ThreadStack(root: "main", threads: []))
        #expect(threadStack(open: "plain", chats: list) == ThreadStack(root: "plain", threads: []))
        // Its chat isn't open any more: the thread opens on its own.
        #expect(threadStack(open: "w2", chats: list) == ThreadStack(root: "w2", threads: []))
        #expect(threadStack(open: nil, chats: list) == ThreadStack(root: nil, threads: []))
    }

    @Test func docksAThreadsOldestQuestionInItsChatButNotItsAsksToRunSomething() {
        let list = [
            chat("main", title: "Split it"),
            chat("w1", title: "reviewer-check-branch", status: .needsYou, lead: "main", role: "Reviewer"),
            chat("w2", title: "Sync layer", status: .needsYou, lead: "main"),
            chat("other", status: .needsYou),
        ]
        let ask = JSONValue.object(["questions": .array([.object(["question": .string("Which route?")])])])
        let waiting = [
            Waiting(at: 5, input: .object(["command": .string("npm test")]), requestId: "p1", slot: "w2", toolName: "Bash"),
            Waiting(at: 3, input: ask, requestId: "q9", slot: "other", toolName: "AskUserQuestion"),
            Waiting(at: 9, input: ask, requestId: "q2", slot: "w2", toolName: "AskUserQuestion"),
            Waiting(at: 7, input: ask, requestId: "q1", slot: "w1", toolName: "AskUserQuestion"),
        ]
        let q = threadQuestionOf(list, waiting: waiting, lead: "main")!
        #expect(q.slot == "w1" && q.title == "check-branch" && q.prompt.id == "q1" && q.prompt.state == .open)
        // Only a Bash ask from a thread: nothing docks. Nor in a thread itself, nor in a chat that's gone.
        #expect(threadQuestionOf(list, waiting: [waiting[0]], lead: "main") == nil)
        #expect(threadQuestionOf(list, waiting: waiting, lead: "w1") == nil)
        #expect(threadQuestionOf(list, waiting: waiting, lead: "gone") == nil)
    }
}
