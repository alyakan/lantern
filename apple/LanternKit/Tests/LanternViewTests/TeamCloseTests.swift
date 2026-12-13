import LanternProtocol
import LanternView
import Testing

private func loss(_ slot: String, _ uncommitted: Int = 0, _ commits: Int = 0, worktree: Bool = true) -> RemoteAgentLoss {
    RemoteAgentLoss(slot: slot, uncommitted: uncommitted, unmergedCommits: commits, worktree: worktree)
}

@Suite struct TeamCloseTests {
    @Test func saysWhatIsLostInWordsAndNothingWhenNothingIs() {
        #expect(lostWords(uncommitted: 1, commits: 1) == "1 uncommitted file and 1 commit that isn't merged")
        #expect(lostWords(uncommitted: 0, commits: 4) == "4 commits that aren't merged")
        #expect(lostWords(uncommitted: 0, commits: 0) == nil)
    }

    @Test func asksOfAThreadAsTheMacsSidebarDoes() {
        #expect(teamCloseQuestion(.agent, title: "gate", check: RemoteCloseCheck(agents: [loss("a")]))
            == TeamCloseQuestion(heading: "Close this thread?", body: "“gate” stops, its worktree and branch are removed, and the chat that started it is told.", lost: nil, yes: "Close thread"))
        #expect(teamCloseQuestion(.agent, title: "gate", check: RemoteCloseCheck(agents: [loss("a", worktree: false)])).body.contains("nothing is removed"))
        let lost = teamCloseQuestion(.agent, title: "gate", check: RemoteCloseCheck(agents: [loss("a", 2)]))
        #expect(lost.lost == "It has 2 uncommitted files. Closing it throws that away for good.")
        #expect(lost.yes == "Discard work and close")
    }

    @Test func asksOfAChatWithThreadsForAllOfThemAddingUpWhatTheyLose() {
        let q = teamCloseQuestion(.lead, title: "Number gate", check: RemoteCloseCheck(agents: [loss("a", 1, 0), loss("b", 0, 2)]))
        #expect(q == TeamCloseQuestion(
            heading: "Close the chat and its 2 threads?",
            body: "“Number gate” and its 2 threads close on your Mac. Each thread's worktree and branch are removed.",
            lost: "Between them they have 1 uncommitted file and 2 commits that aren't merged. Closing them throws that away for good.",
            yes: "Discard work and close all"))
        #expect(teamCloseQuestion(.lead, title: "One", check: RemoteCloseCheck(agents: [loss("a")])).heading == "Close the chat and its 1 thread?")
        let solo = teamCloseQuestion(.lead, title: "Solo", check: RemoteCloseCheck(agents: []))
        #expect(solo.heading == "Close the chat?" && solo.lost == nil && solo.yes == "Close chat")
    }

    @Test func agreesToLoseExactlyWhatWasShownAgentByAgent() {
        #expect(agreedOf(RemoteCloseCheck(agents: [loss("a", 1, 0), loss("b", 0, 2)]))
            == ["a": RemoteAgreed(uncommitted: 1, unmergedCommits: 0), "b": RemoteAgreed(uncommitted: 0, unmergedCommits: 2)])
    }
}
