import LanternProtocol
import LanternSync
import LanternView
import Testing

private func chat(_ slot: String, title: String? = "A chat", status: ChatStatus = .idle, lead: String? = nil, role: String? = nil,
                  preview: String? = nil, activeAt: Int = 1000, coordinator: Bool? = nil, resolved: Bool? = nil, ready: Bool? = nil,
                  suggestions: [RemoteThreadSuggestion]? = nil) -> RemoteChat {
    RemoteChat(activeAt: activeAt, coordinator: coordinator, lastSeq: 1, lead: lead, preview: preview, project: "lantern", readyToMerge: ready, resolved: resolved,
               role: role, slot: slot, status: status, suggestions: suggestions, title: title)
}

@Suite("A chat's threads, over its message box")
struct ThreadsTests {
    let now = 100 * 60000

    @Test func aThreadWaitingOnYouSaysWhatItAsks() {
        let list = [chat("main"), chat("w1", title: "Login", status: .needsYou, lead: "main"), chat("w2", title: "Sync", status: .needsYou, lead: "main"), chat("w3", status: .working, lead: "main")]
        let waiting = [
            Waiting(at: 1, input: .object(["questions": .array([.object(["question": .string("Remember the email?"), "options": .array([])])])]), requestId: "q", slot: "w1", toolName: "AskUserQuestion"),
            Waiting(at: 2, input: .object(["command": .string("npm test"), "description": .string("Run the tests")]), requestId: "b", slot: "w2", toolName: "Bash"),
        ]
        let rows = threadsOf(list, lead: "main", now: now, waiting: waiting)!.groups.flatMap(\.rows)
        #expect(rows.map(\.asks) == ["Remember the email?", "Run the tests", nil])
    }

    @Test func hasNoneForAChatWithoutThreadsNorForAThreadItself() {
        let list = [chat("main"), chat("w1", lead: "main"), chat("plain")]
        #expect(threadsOf(list, lead: "plain", now: now) == nil)
        #expect(threadsOf(list, lead: "w1", now: now) == nil)
        #expect(threadsOf(list, lead: "gone", now: now) == nil)
    }

    @Test func aThreadBeingMarkedKeepsItsPlaceUntilItsRowHasSaidSo() {
        // The Mac's list has them already: w1 done, w2 open again.
        let list = [chat("main"), chat("w1", lead: "main", resolved: true), chat("w2", lead: "main", resolved: false), chat("w3", lead: "main")]
        let held = threadsOf(beforeMarking(list, ["w1": true, "w2": false]), lead: "main", now: now)!
        #expect(held.groups.flatMap(\.rows).map(\.slot) == ["w1", "w3"])
        #expect(held.resolved.map(\.slot) == ["w2"])
        #expect(beforeMarking(list, [:]) == list)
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

    @Test func aThreadWithAnOpenMergeProposalIsReadyToMergeUnlessItNeedsYouAsTheMacGroupsIt() {
        let list = [
            chat("main"),
            // Asking the user beats a merge to approve, as on the Mac.
            chat("w1", title: "Docs", status: .needsYou, lead: "main", ready: true),
            chat("w2", title: "Login", status: .idle, lead: "main", ready: true),
            chat("w3", title: "Sync", status: .needsYou, lead: "main"),
            chat("w4", title: "Rows", status: .working, lead: "main", ready: true),
            chat("w5", title: "Copy", status: .working, lead: "main"),
        ]
        let t = threadsOf(list, lead: "main", now: now)!
        #expect(t.groups.map(\.title) == ["Waiting on you", "Ready to merge", "Working"])
        #expect(t.groups.map { $0.rows.map(\.slot) } == [["w1", "w3"], ["w2", "w4"], ["w5"]])
        #expect(t.groups[1].rows.allSatisfy { $0.readyToMerge })
        #expect(t.ready == 2 && t.needsYou == 2)
        #expect(t.line == "5 threads · 2 need you · 2 ready to merge · 1 working")
    }

    @Test func aResolvedThreadFoldsAwayOutOfTheGroupsAndTheLineAndCanBeReopened() {
        let list = [
            chat("main"),
            chat("w1", title: "Working one", status: .working, lead: "main"),
            chat("w2", title: "Old", status: .needsYou, lead: "main", activeAt: 10, resolved: true),
            chat("w3", title: "Newer", status: .idle, lead: "main", activeAt: 20, resolved: true, ready: true),
        ]
        let t = threadsOf(list, lead: "main", now: now)!
        // One that needs you isn't folded away, as on the Mac.
        #expect(t.groups.map(\.title) == ["Waiting on you", "Working"])
        #expect(t.resolved.map(\.slot) == ["w3"])
        #expect(t.resolved.allSatisfy { $0.resolved })
        // Its merge still waits on the user, so it is said (and has a card), though the thread itself is folded away.
        #expect(t.line == "2 threads · 1 needs you · 1 ready to merge · 1 working")
        #expect(t.needsYou == 1 && t.ready == 1)
        let older = threadsOf(list.map { $0.slot == "w2" ? chat("w2", title: "Old", status: .idle, lead: "main", activeAt: 10, resolved: true) : $0 }, lead: "main", now: now)!
        #expect(older.resolved.map(\.slot) == ["w2", "w3"], "oldest first, as every group is")
        // Everything resolved: the line says so, and the sheet is still there to reopen them.
        let all = threadsOf([chat("main"), chat("w2", lead: "main", resolved: true)], lead: "main", now: now)!
        #expect(all.groups.isEmpty && all.resolved.count == 1 && all.line == "1 resolved")
    }

    @Test func aCoordinatorsSuggestionsAreWhatWaitsAndOnlyForAChatThatLeads() {
        let waiting = [RemoteThreadSuggestion(id: "s1", name: " Fix the flaky test ", why: "Run it serially"), RemoteThreadSuggestion(id: "s2", name: "  ", why: "no name"), RemoteThreadSuggestion(id: "s3", name: "Docs", why: "")]
        let list = [chat("main", coordinator: true, suggestions: waiting), chat("w1", lead: "main", suggestions: waiting), chat("plain")]
        #expect(suggestionsOf(list, lead: "main") == [SuggestedThread(id: "s1", name: "Fix the flaky test", why: "Run it serially"), SuggestedThread(id: "s3", name: "Docs", why: "")])
        #expect(suggestionsOf(list, lead: "w1").isEmpty, "a thread has none")
        #expect(suggestionsOf(list, lead: "plain").isEmpty)
        #expect(suggestionsOf(list, lead: "gone").isEmpty)
    }

    @Test func aProjectHasACoordinatorOnceAChatOfItIsOneAndItStandsFirst() {
        let list = [chat("a"), chat("main", coordinator: true), chat("w1", lead: "main", coordinator: true)]
        #expect(hasCoordinator(list, project: "lantern"))
        #expect(!hasCoordinator(list, project: "fuelfox"))
        #expect(!hasCoordinator([chat("a"), chat("w1", lead: "main", coordinator: true)], project: "lantern"), "a thread is never the coordinator")
        let shown = coordinatorFirst(rows([chat("a", status: .needsYou), chat("main", coordinator: true), chat("b", status: .working)], now: now))
        #expect(shown.map(\.slot) == ["main", "a", "b"])
        #expect(shown.first?.coordinator == true && shown.dropFirst().allSatisfy { !$0.coordinator })
    }

    @Test func leavesOutAGroupWithNothingInIt() {
        let t = threadsOf([chat("main"), chat("w1", status: .working, lead: "main")], lead: "main", now: now)!
        #expect(t.groups.map(\.title) == ["Working"])
        #expect(t.line == "1 thread · working")
    }

    @Test func namesAThreadByItsNameAndNeverARoleEvenWhenAnOlderMacSendsOne() {
        let t = threadsOf([chat("main"), chat("w1", title: "Login form", lead: "main", role: "Reviewer"), chat("w2", title: " ", lead: "main")], lead: "main", now: now)!
        #expect(t.groups[0].rows.map(\.title) == ["Login form", "A thread"])
    }

    @Test func aThreadLinksBackToTheChatThatStartedItWhileThatChatIsOpen() {
        let list = [chat("main", title: "Build the login flow"), chat("w1", lead: "main"), chat("w2", lead: "closed")]
        #expect(threadParentOf(list, slot: "w1") == ThreadParent(slot: "main", title: "Build the login flow"))
        #expect(threadParentOf(list, slot: "w2") == nil)
        #expect(threadParentOf(list, slot: "main") == nil)
        #expect(threadParentOf([chat("main", title: nil), chat("w1", lead: "main")], slot: "w1")?.title == "New chat")
    }

    @Test func aCoordinatorIsCalledByItsProjectAndEveryOtherChatByItsOwnName() {
        let lead = chat("main", title: "Coordinator", coordinator: true)
        #expect(nameOf(lead) == "lantern")
        #expect(nameOf(chat("w1", title: "Login form", lead: "main")) == "Login form")
        #expect(nameOf(chat("plain", title: "Fix the build")) == "Fix the build")
        #expect(threadParentOf([lead, chat("w1", lead: "main")], slot: "w1")?.title == "lantern")
        var nameless = lead
        nameless.project = ""
        #expect(nameOf(nameless) == "Coordinator")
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

    /// A tapped notification shows its chat even when that chat is the one already open, under a thread or behind its Back.
    @Test func aTappedNotificationShowsItsChatInTheStackThatHoldsIt() {
        let list = [chat("main"), chat("w1", lead: "main"), chat("plain")]
        #expect(stackShowing("main", root: "main", chats: list) == [])
        #expect(stackShowing("w1", root: "main", chats: list) == ["w1"])
        // Another chat's: the app opens that one in this one's place.
        #expect(stackShowing("plain", root: "main", chats: list) == nil)
        #expect(stackShowing(nil, root: "main", chats: list) == nil)
    }

    @Test func docksAThreadsOldestQuestionInItsChatButNotItsAsksToRunSomething() {
        let list = [
            chat("main", title: "Split it"),
            chat("w1", title: "Check branch", status: .needsYou, lead: "main", role: "Reviewer"),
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
        #expect(q.slot == "w1" && q.title == "Check branch" && q.prompt.id == "q1" && q.prompt.state == .open)
        // Only a Bash ask from a thread: nothing docks. Nor in a thread itself, nor in a chat that's gone.
        #expect(threadQuestionOf(list, waiting: [waiting[0]], lead: "main") == nil)
        #expect(threadQuestionOf(list, waiting: waiting, lead: "w1") == nil)
        #expect(threadQuestionOf(list, waiting: waiting, lead: "gone") == nil)
    }
}

@Suite("A project that has a coordinator opens into it")
struct CoordinatorProjectTests {
    let now = 100 * 60000

    private func project(_ slot: String, _ project: String, title: String = "A chat", status: ChatStatus = .idle, lead: String? = nil,
                         coordinator: Bool? = nil, activeAt: Int = 1000) -> RemoteChat {
        RemoteChat(activeAt: activeAt, coordinator: coordinator, lastSeq: 1, lead: lead, project: project, slot: slot, status: status, title: title)
    }

    @Test func findsTheCoordinatorOfAProjectAndNoneForAProjectWithout() {
        let list = [project("a", "lantern"), project("c", "lantern", coordinator: true), project("t", "lantern", lead: "c"), project("x", "fuelfox")]
        #expect(coordinatorOf(list, project: "lantern") == "c")
        #expect(coordinatorOf(list, project: "fuelfox") == nil)
        #expect(coordinatorOf(list, project: "nowhere") == nil)
        #expect(hasCoordinator(list, project: "lantern"))
        // A thread is never a project's coordinator, whatever it is marked.
        #expect(coordinatorOf([project("t", "lantern", lead: "c", coordinator: true)], project: "lantern") == nil)
    }

    @Test func listsTheChatsBesideTheCoordinatorButNotItsThreadsNorOtherProjects() {
        let list = [
            project("c", "lantern", title: "Coordinator", coordinator: true),
            project("t1", "lantern", title: "Login form", lead: "c"),
            project("r1", "lantern", title: "Routine: nightly", activeAt: 3000),
            project("r2", "lantern", title: "Routine: weekly", status: .needsYou, activeAt: 2000),
            project("x", "fuelfox", title: "Elsewhere"),
        ]
        let others = otherChatsOf(list, coordinator: "c", now: now)
        // Needing you first, then the rest by when they last did something.
        #expect(others.map(\.slot) == ["r2", "r1"])
        #expect(others.map(\.label) == ["Needs you", "Done"])
    }

    @Test func hasNoOthersForAChatThatIsNotACoordinator() {
        let list = [project("c", "lantern", coordinator: true), project("a", "lantern"), project("t", "lantern", lead: "c")]
        #expect(otherChatsOf(list, coordinator: "a", now: now).isEmpty)
        #expect(otherChatsOf(list, coordinator: "t", now: now).isEmpty)
        #expect(otherChatsOf(list, coordinator: "gone", now: now).isEmpty)
        #expect(otherChatsOf([project("c", "lantern", coordinator: true)], coordinator: "c", now: now).isEmpty)
    }

    @Test func saysHowManyOtherChatsThereAre() {
        #expect(otherChatsLine(1) == "1 other chat")
        #expect(otherChatsLine(3) == "3 other chats")
    }
}

@Suite("A coordinator's switch for answering its threads' approvals")
struct ApprovalsSwitchTests {
    private func chat(_ slot: String, coordinator: Bool? = nil, lead: String? = nil, on: Bool? = nil, permissions: RemotePermissions? = nil) -> RemoteChat {
        RemoteChat(activeAt: 1, answersApprovals: on, coordinator: coordinator, lastSeq: 1, lead: lead, permissions: permissions, slot: slot, status: .idle)
    }

    @Test func isShownOnACoordinatorOffUntilTheMacSaysItIsOn() {
        let off = approvalsSwitchOf([chat("c", coordinator: true, permissions: .auto)], slot: "c", macHas: true)
        #expect(off?.on == false)
        let on = approvalsSwitchOf([chat("c", coordinator: true, on: true, permissions: .auto)], slot: "c", macHas: true)
        #expect(on?.on == true)
        #expect(on?.note.contains("Auto") == true && on?.note.contains("never denies") == true)
    }

    @Test func isNotShownForAMacThatLacksItNorForAThreadNorForAChatThatIsNoCoordinator() {
        let list = [chat("c", coordinator: true, permissions: .auto), chat("t", coordinator: true, lead: "c"), chat("plain")]
        #expect(approvalsSwitchOf(list, slot: "c", macHas: false) == nil)
        #expect(approvalsSwitchOf(list, slot: "t", macHas: true) == nil)
        #expect(approvalsSwitchOf(list, slot: "plain", macHas: true) == nil)
        #expect(approvalsSwitchOf(list, slot: "gone", macHas: true) == nil)
    }

    @Test func saysItDoesNothingWhileTheChatIsOnAsk() {
        let ask = approvalsSwitchOf([chat("c", coordinator: true, on: true, permissions: .ask)], slot: "c", macHas: true)
        #expect(ask?.note.contains("on Ask") == true)
        let none = approvalsSwitchOf([chat("c", coordinator: true, on: true)], slot: "c", macHas: true)
        #expect(none?.note.contains("on Ask") == true)
        let auto = approvalsSwitchOf([chat("c", coordinator: true, on: true, permissions: .auto)], slot: "c", macHas: true)
        #expect(auto?.note.contains("on Ask") == false)
    }

    @Test func theShortLineSaysWhyItDoesNothingWhileOnAsk() {
        let ask = approvalsSwitchOf([chat("c", coordinator: true, on: true, permissions: .ask)], slot: "c", macHas: true)
        #expect(ask?.short == "Does nothing while this chat is on Ask.")
        #expect(ask?.warns == true)
        let none = approvalsSwitchOf([chat("c", coordinator: true, on: true)], slot: "c", macHas: true)
        #expect(none?.short == "Does nothing while this chat is on Ask.")
        #expect(none?.warns == true)
    }

    @Test func theShortLineSaysWhatItMayAllowWhileOnAuto() {
        let auto = approvalsSwitchOf([chat("c", coordinator: true, on: true, permissions: .auto)], slot: "c", macHas: true)
        #expect(auto?.short == "Work inside a thread's folder. Only on Auto.")
        #expect(auto?.warns == false)
        let off = approvalsSwitchOf([chat("c", coordinator: true, permissions: .ask)], slot: "c", macHas: true)
        #expect(off?.short == "Work inside a thread's folder. Only on Auto.")
        #expect(off?.warns == false)
    }
}

@Suite("The Threads button in a chat's bar")
struct ThreadsButtonTests {
    let now = 100 * 60000

    @Test func theButtonCountsTheOpenThreadsAndNotTheResolvedOnes() {
        let list = [chat("main"), chat("w1", status: .idle, lead: "main"), chat("w2", status: .working, lead: "main"), chat("w3", status: .idle, lead: "main", resolved: true)]
        let b = threadsButtonOf(threads: threadsOf(list, lead: "main", now: now), others: [])
        #expect(b?.count == 2)
        #expect(b?.line == "2 threads · 1 working")
    }

    @Test func theButtonIsSaffronWhenAThreadNeedsYouEvenWithOthersWorking() {
        let list = [chat("main"), chat("w1", status: .needsYou, lead: "main"), chat("w2", status: .working, lead: "main")]
        #expect(threadsButtonOf(threads: threadsOf(list, lead: "main", now: now), others: [])?.tint == .needsYou)
    }

    @Test func theButtonIsTheWorkingColourWhenOnlyWorkAndMutedWhenAllIdle() {
        let working = [chat("main"), chat("w1", status: .working, lead: "main"), chat("w2", status: .idle, lead: "main")]
        #expect(threadsButtonOf(threads: threadsOf(working, lead: "main", now: now), others: [])?.tint == .working)
        let idle = [chat("main"), chat("w1", status: .idle, lead: "main"), chat("w2", status: .asleep, lead: "main")]
        let b = threadsButtonOf(threads: threadsOf(idle, lead: "main", now: now), others: [])
        #expect(b?.tint == .idle)
        #expect(b?.line == "2 threads · all idle")
    }

    @Test func aChatWithOnlyOtherChatsShowsThatCountMuted() {
        let list = [chat("main", coordinator: true), chat("r1", status: .needsYou), chat("r2", status: .working)]
        let others = otherChatsOf(list, coordinator: "main", now: now)
        let b = threadsButtonOf(threads: threadsOf(list, lead: "main", now: now), others: others)
        #expect(b == ThreadsButtonState(count: 2, tint: .idle, line: "2 other chats"))
    }

    @Test func noButtonWithoutThreadsOrOtherChats() {
        #expect(threadsButtonOf(threads: nil, others: []) == nil)
    }

    @Test func aChatWhoseThreadsAreAllResolvedKeepsTheButtonWithoutACount() {
        let list = [chat("main"), chat("w1", status: .idle, lead: "main", resolved: true)]
        let b = threadsButtonOf(threads: threadsOf(list, lead: "main", now: now), others: [])
        #expect(b?.count == 0)
        #expect(b?.tint == .idle)
    }
}

@Suite("A row of the Threads page")
struct ThreadRowTests {
    let now = 10 * 24 * 60 * 60000

    private func entry(_ status: ChatStatus, ago: Int = 0, progress: RemoteThreadProgress? = nil, resolved: Bool? = nil, ready: Bool? = nil, failed: Bool? = nil, seen: [String: Int]? = nil) throws -> ThreadEntry {
        var c = chat("w1", status: status, lead: "main", resolved: resolved)
        c.activeAt = now - ago
        c.progress = progress
        c.readyToMerge = ready
        c.failed = failed
        let threads = try #require(threadsOf([chat("main"), c], lead: "main", now: now, seen: seen))
        return try #require(threads.groups.flatMap(\.rows).first ?? threads.resolved.first)
    }

    @Test func aWorkingThreadShowsHowFarItsChecklistHasGot() throws {
        let e = try entry(.working, progress: RemoteThreadProgress(done: 2, total: 5))
        #expect(e.mark == .working(0.4))
        #expect(e.tag == .steps("2 of 5 steps"))
        #expect(e.last == nil)
    }

    @Test func aWorkingThreadWithoutAChecklistHasNothingUnderIt() throws {
        #expect(try entry(.working).mark == .working(nil))
        #expect(try entry(.working).tag == nil)
        #expect(try entry(.working, progress: RemoteThreadProgress(done: 0, total: 0)).tag == nil)
    }

    @Test func whatYouCanDoAboutItHangsUnderItsRow() throws {
        #expect(try entry(.needsYou, progress: RemoteThreadProgress(done: 1, total: 3)).tag == .answer)
        #expect(try entry(.idle, ready: true).tag == .merge)
        #expect(try entry(.idle, ready: true).mark == .ready)
        // Its question comes before its merge.
        #expect(try entry(.needsYou, ready: true).tag == .answer)
    }

    @Test func itsMarkAndWhatHangsUnderItAgreeWithItsGroup() throws {
        func listed(_ status: ChatStatus, resolved: Bool? = nil, ready: Bool? = nil) throws -> (String?, ThreadEntry) {
            var c = chat("w1", status: status, lead: "main", resolved: resolved)
            c.readyToMerge = ready
            c.progress = RemoteThreadProgress(done: 1, total: 2)
            let threads = try #require(threadsOf([chat("main"), c], lead: "main", now: now))
            return (threads.groups.first?.title, try #require(threads.groups.first?.rows.first ?? threads.resolved.first))
        }
        // Still working with its merge proposed: under Ready to merge, with Merge.
        let (group, merging) = try listed(.working, ready: true)
        #expect(group == "Ready to merge" && merging.mark == .ready && merging.tag == .merge)
        // Marked done, then it asked something: under Waiting on you, with Answer.
        let (waiting, asking) = try listed(.needsYou, resolved: true)
        #expect(waiting == "Waiting on you" && asking.mark == .waiting && asking.tag == .answer)
        // Marked done with its merge open: folded under Resolved, still with Merge.
        let (none, done) = try listed(.idle, resolved: true, ready: true)
        #expect(none == nil && done.mark == .resolved && done.tag == .merge)
    }

    @Test func aRestingThreadSaysWhenItLastDidSomethingInTheFewestLetters() throws {
        #expect(try entry(.idle, ago: 12 * 60000).last == "12m")
        #expect(try entry(.asleep, ago: 3 * 24 * 60 * 60000).last == "3d")
        #expect(try entry(.idle, ago: 12 * 60000).tag == nil)
        #expect(try entry(.working, ago: 6 * 60000).last == "6m")
        // The Mac doesn't know (it sends 0).
        #expect(try entry(.asleep, ago: now).last == nil)
    }

    @Test func aThreadThatStoppedOnAnErrorOrIsDoneHasItsOwnMark() throws {
        #expect(try entry(.ended, failed: true).mark == .failed)
        #expect(try entry(.ended).mark == .idle)
        #expect(try entry(.idle, resolved: true).mark == .resolved)
    }

    @Test func itIsUnreadOnceItHasGoneOnSinceItWasShownAndAResolvedOneNever() throws {
        #expect(try entry(.idle, ago: 60000, seen: ["w1": now - 5 * 60000]).unread)
        #expect(try !entry(.idle, ago: 60000, seen: ["w1": now - 60000]).unread)
        #expect(try !entry(.idle, ago: 60000, resolved: true, seen: [:]).unread)
        #expect(try !entry(.idle, ago: 60000).unread)
    }

    @Test func aSearchFindsThreadsByNameOrByWhatTheyAreDoing() {
        func row(_ slot: String, _ title: String, _ line: String?) -> RemoteChat {
            var c = chat(slot, status: .idle, lead: "main")
            c.title = title
            c.preview = line
            return c
        }
        let list = [chat("main"), row("a", "Login form", "Tests pass"), row("b", "Sync layer", nil), row("c", "Café menu", "Checked the login page")]
        let rows = threadsOf(list, lead: "main", now: now)?.groups.flatMap(\.rows) ?? []
        #expect(threadsMatching("login", in: rows).map(\.slot) == ["a", "c"])
        #expect(threadsMatching("page LOGIN", in: rows).map(\.slot) == ["c"])
        #expect(threadsMatching("cafe", in: rows).map(\.slot) == ["c"])
        #expect(threadsMatching("  ", in: rows).count == 3)
        #expect(threadsMatching("nothing", in: rows).isEmpty)
    }
}
