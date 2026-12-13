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

    @Test func asksOfAnAgentAsTheMacsSidebarDoes() {
        #expect(teamCloseQuestion(.agent, title: "gate", check: RemoteCloseCheck(agents: [loss("a")]))
            == TeamCloseQuestion(heading: "Close this agent?", body: "“gate” stops, its worktree and branch are removed, and its Lead is told.", lost: nil, yes: "Close agent"))
        #expect(teamCloseQuestion(.agent, title: "gate", check: RemoteCloseCheck(agents: [loss("a", worktree: false)])).body.contains("nothing is removed"))
        let lost = teamCloseQuestion(.agent, title: "gate", check: RemoteCloseCheck(agents: [loss("a", 2)]))
        #expect(lost.lost == "It has 2 uncommitted files. Closing it throws that away for good.")
        #expect(lost.yes == "Discard work and close")
    }

    @Test func asksOfALeadForTheWholeTeamAddingUpWhatItsAgentsLose() {
        let q = teamCloseQuestion(.lead, title: "Number gate", check: RemoteCloseCheck(agents: [loss("a", 1, 0), loss("b", 0, 2)]))
        #expect(q == TeamCloseQuestion(
            heading: "Close this team?",
            body: "“Number gate” and its 2 agents close on your Mac. Each agent's worktree and branch are removed.",
            lost: "Between them they have 1 uncommitted file and 2 commits that aren't merged. Closing the team throws that away for good.",
            yes: "Discard work and close team"))
        let solo = teamCloseQuestion(.lead, title: "Solo", check: RemoteCloseCheck(agents: []))
        #expect(solo.lost == nil && solo.yes == "Close team")
    }

    @Test func agreesToLoseExactlyWhatWasShownAgentByAgent() {
        #expect(agreedOf(RemoteCloseCheck(agents: [loss("a", 1, 0), loss("b", 0, 2)]))
            == ["a": RemoteAgreed(uncommitted: 1, unmergedCommits: 0), "b": RemoteAgreed(uncommitted: 0, unmergedCommits: 2)])
    }
}
