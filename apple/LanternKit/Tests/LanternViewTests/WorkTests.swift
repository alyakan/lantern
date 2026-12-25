import LanternProtocol
import LanternView
import Testing

private func item(_ key: String, repo: String = "lantern", stage: String = "checks", tone: String = "bad", word: String = "Checks failing",
                  meta: String = "lantern · b", at: Int? = nil, number: Int? = nil, feature: String? = nil, issue: String? = nil,
                  url: String? = nil, stepOnly: Bool = false, fold: String? = nil, next: RemoteWorkNext? = nil, issueUrl: String? = nil,
                  stack: RemoteWorkStack? = nil) -> RemoteWorkItem {
    RemoteWorkItem(at: at, feature: feature, fold: fold, issue: issue, issueUrl: issueUrl, key: key, meta: meta, next: next, number: number,
                   repo: repo, sig: "s", stack: stack, stage: stage, stepOnly: stepOnly, title: key, tone: tone, url: url, word: word)
}

private let step = RemoteWorkNext(button: "Do it", what: "Fix", yours: false)

@Suite("Your work on the phone")
struct WorkTests {
    @Test func aStateThisAppDoesNotKnowIsTheQuietestOnItsWay() {
        #expect(workTone(item("x", tone: "from-the-future")) == .wait)
        #expect(workTone(item("x", tone: "you")) == .you)
    }

    @Test func thePathRunsFromTheIssueOnlyWithLinearAndSkipsAnIssueWorkHasNot() {
        let nodes = { (i: RemoteWorkItem, issues: Bool) in workPath(i, issues: issues).map { "\($0.stage):\($0.state)" } }
        #expect(nodes(item("a"), false) == ["local:past", "pr:past", "checks:now", "review:ahead", "merge:ahead", "release:ahead"])
        #expect(nodes(item("a"), true).first == "issue:skip")
        #expect(nodes(item("a", issue: "ENG-1"), true).first == "issue:past")
        // Done is behind it all, the release node included.
        #expect(workPath(item("d", stage: "release", tone: "done"), issues: false).allSatisfy { $0.state == .past })
        #expect(workPath(item("a"), issues: false).map(\.label) == ["Local", "PR", "Checks", "Review", "Merge", "Release"])
    }

    @Test func aLineGetsItsTimeFilledInAndLeavesOutWhatTheHeadingSays() {
        let now = 10 * 3_600_000
        #expect(workMeta(item("a", meta: "lantern · merged {ago}", at: now - 2 * 3_600_000), now: now) == "lantern · merged 2 h ago")
        #expect(workMeta(item("a", meta: "lantern · merged {ago}", at: now - 10000), now: now) == "lantern · merged just now")
        #expect(workMeta(item("a", meta: "lantern · merged {ago}"), now: now) == "lantern · merged a while ago")
        #expect(workMeta(item("a", meta: "lantern · b"), now: now) == "lantern · b")
        #expect(metaUnder(item("a", meta: "ENG-1 · Sync · lantern"), now: now, heading: "Sync") == "ENG-1 · lantern")
        #expect(metaUnder(item("a", meta: "ENG-1 · Sync · lantern"), now: now, heading: nil) == "ENG-1 · Sync · lantern")
    }

    @Test func aStackedPullRequestSaysItsPlaceOnItsLine() {
        let stacked = item("s", meta: "ENG-1 · lantern · b", feature: "Sync", stack: RemoteWorkStack(id: 4, of: 3, on: 4, pos: 2))
        #expect(lineUnder(stacked, now: 0, heading: "lantern") == "ENG-1 · b · stack 2 of 3 · on #4")
        #expect(lineUnder(stacked, now: 0, heading: "Sync", chip: true) == "ENG-1 · b · stack 2 of 3 · on #4")
        #expect(lineUnder(stacked, now: 0, heading: nil) == "ENG-1 · lantern · b · stack 2 of 3 · on #4")
        #expect(stackWord(RemoteWorkStack(id: 4, of: 2, pos: 1)) == "stack 1 of 2")
    }

    @Test func onlyAnHttpsPageOnGitHubOrLinearOpens() {
        for ok in ["https://github.com/aly/lantern/pull/7", "https://linear.app/team/issue/ENG-1"] { #expect(safeLink(ok)) }
        for bad in [nil, "", "http://github.com/a/b", "https://github.com.evil.example/x", "https://github.com@evil.example/x", "https://github.com/",
                    "javascript:alert(1)", "https://github.com/a b", "https://github.com/a\\b", "https://linear.app/\u{0}x"] {
            #expect(!safeLink(bad), "\(bad ?? "nil")")
        }
        #expect(workLinks(item("a", url: "https://github.com/aly/lantern/pull/7", issueUrl: "https://linear.app/a/issue/ENG-1"))
            == WorkLinks(github: "https://github.com/aly/lantern/pull/7", linear: "https://linear.app/a/issue/ENG-1"))
        #expect(workLinks(item("b", url: "https://linear.app/a/issue/ENG-2")) == WorkLinks(github: nil, linear: "https://linear.app/a/issue/ENG-2"))
        #expect(workLinks(item("c", url: "https://evil.example/", issueUrl: "javascript:x")) == WorkLinks(github: nil, linear: nil))
    }

    @Test func nextStepsPutWhatIsYoursFirstThenWhatIsBlocked() {
        let items = [item("wait", tone: "wait", next: step), item("todo", tone: "todo", next: step), item("bad", next: step), item("none"),
                     item("you", tone: "you", next: step), item("local", tone: "local", next: step)]
        #expect(nextSteps(items).map(\.key) == ["you", "bad", "local", "todo", "wait"])
    }

    @Test func aStepWithNoRowOfItsOwnIsNotListed() {
        #expect(standing([item("a"), item("release", stepOnly: true)]).map(\.key) == ["a"])
    }

    @Test func groupsByProjectTheFirstItemsFirst() {
        let items = [item("a", repo: "web"), item("b", repo: "lantern"), item("c", repo: "web", tone: "todo"), item("d", repo: "lantern")]
        #expect(groupByProject(items).map { "\($0.key):\($0.items.map(\.key).joined())" } == ["web:ac", "lantern:bd"])
    }

    @Test func blockedYourCallAndNeedsMovingNeedYouAndFoldedWorkShipped() {
        #expect(["bad", "you", "move"].map { workBucket(item("a", tone: $0)) } == [.attn, .attn, .attn])
        #expect(workBucket(item("a", tone: "todo")) == .start)
        #expect(workBucket(item("a", tone: "wait")) == .moving)
        #expect(workBucket(item("a", tone: "local")) == .moving)
        #expect(workBucket(item("a", tone: "ready")) == .shipped)
        #expect(workBucket(item("a", tone: "done")) == .shipped)
        // An older Mac sends Ready as a waiting item with a fold.
        #expect(workBucket(item("a", tone: "wait", fold: "ready")) == .shipped)
        #expect(workBucket(item("a", tone: "newer")) == .moving)
    }

    @Test func whatNeedsYouIsYourCallThenBlockedThenATicketToMove() {
        let items = [item("move", tone: "move"), item("bad"), item("wait", tone: "wait"), item("you", tone: "you")]
        #expect(askOf(items).map(\.key) == ["you", "bad", "move"])
    }

    private func stacked(_ key: String, _ pos: Int, id: Int = 531, repo: String = "lantern", tone: String = "bad") -> RemoteWorkItem {
        item(key, repo: repo, tone: tone, number: id + pos - 1, stack: RemoteWorkStack(id: id, of: 3, on: pos > 1 ? id + pos - 2 : nil, pos: pos))
    }

    @Test func aStacksOpenPullRequestsStayTogetherBottomFirstInTheFirstSectionHoldingOne() {
        let top = stacked("top", 3), bottom = stacked("bottom", 1), mid = stacked("mid", 2), lone = item("lone")
        let sections = stackSections([[top, lone], [bottom, mid]])
        #expect(sections[0] == [.stack(key: "lantern#531", items: [bottom, mid, top]), .item(lone)])
        #expect(sections[1].isEmpty)
    }

    @Test func aStackWithOneOpenIsAPlainRowAndStacksOfTwoProjectsStayApart() {
        let only = stacked("only", 2), other = stacked("other", 1, repo: "fuelfox")
        #expect(stackSections([[only, other]]) == [[.item(only), .item(other)]])
    }

    @Test func aStacksRowIsLedByThePullRequestThatNeedsYouElseTheBottom() {
        let bottom = stacked("bottom", 1, tone: "wait"), top = stacked("top", 3)
        #expect(stackLead([bottom, stacked("mid", 2, tone: "wait"), top]).key == "top")
        #expect(stackLead([bottom, stacked("mid", 2, tone: "wait")]).key == "bottom")
    }

    @Test func aRowsButtonIsTheStepsFirstWord() {
        #expect(shortStep("Fix failing checks") == "Fix")
        #expect(shortStep("Merge…") == "Merge")
        #expect(shortStep("…") == "…")
    }

    @Test func aSearchFindsANameANumberAnIssueAFeatureARepoOrABranch() {
        var i = item("Sync the chats", repo: "lantern", number: 412, feature: "Phone", issue: "ENG-9")
        i.branch = "feat/sync"
        for typed in ["sync THE", "#412", "eng-9", "phone", "lant", "feat/"] { #expect(workSays(i, typed), "\(typed)") }
        #expect(!workSays(i, "fuelfox"))
    }

    @Test func aStepsOutcomeSaysWhereItWentAndThatYoursAsksFirst() {
        #expect(stepOutcome(RemoteWorkStep(kind: "started", to: "lantern"), yours: false) == "Started a chat in lantern")
        #expect(stepOutcome(RemoteWorkStep(kind: "sent", to: "Fix the build"), yours: true)
            == "Sent to “Fix the build”. It asks you before anything happens.")
    }
}

@Suite("The Work page")
struct WorkBoardTests {
    private func work(_ items: [RemoteWorkItem], looked: Bool = true, issues: Bool = false) -> RemoteWork {
        RemoteWork(blind: [], issues: issues, items: items, looked: looked)
    }

    @Test func thePageBesideTheListShowsWhatIsPickedElseTheFirstThatIsYourMove() {
        let all = [item("moving", tone: "wait"), item("mine", tone: "you"), item("done", stage: "release", tone: "done")]
        let board = workBoard(work(all), only: nil)
        #expect(workShown(board, picked: nil) == "mine")
        #expect(workShown(board, picked: "moving") == "moving")
        #expect(workShown(board, picked: "done") == "done")
        // Gone from the list: back to the first.
        #expect(workShown(board, picked: "merged-away") == "mine")
        #expect(workShown(workBoard(work([]), only: nil), picked: "x") == nil)
        // A stack is led by the one that needs you, and any of it can be picked.
        let stack = workBoard(work([item("a", tone: "wait", stack: .init(id: 7, of: 2, pos: 1)), item("b", stack: .init(id: 7, of: 2, pos: 2))]), only: nil)
        #expect(workShown(stack, picked: nil) == "b")
        #expect(workShown(stack, picked: "a") == "a")
    }

    @Test func splitsWhatIsOpenIntoYourMoveAndWaitingAndShippedIntoReadyAndDone() {
        let board = workBoard(work([item("bad"), item("wait", tone: "wait"), item("todo", tone: "todo"), item("ready", tone: "ready"),
                                    item("done", tone: "done", fold: "done")]), only: nil)
        #expect(board.yourMove == [.item(item("bad"))])
        #expect(board.waiting.map(\.id) == ["wait", "todo"])
        #expect(board.ready.map(\.repo) == ["lantern"])
        #expect(board.ready.first?.items.map(\.key) == ["ready"])
        #expect(board.done.map(\.key) == ["done"])
    }

    @Test func aReleaseStepRidesOnItsProjectsReadyLine() {
        let release = item("release", tone: "ready", stepOnly: true, next: RemoteWorkNext(button: "Release…", what: "Release", yours: true))
        let board = workBoard(work([item("r1", tone: "ready"), item("r2", repo: "web", tone: "ready", fold: "ready"), release]), only: nil)
        #expect(board.ready.map(\.repo) == ["lantern", "web"])
        #expect(board.ready.first?.release?.key == "release")
        #expect(board.ready.last?.release == nil)
        // The release step is no row of its own.
        #expect(board.ready.first?.items.map(\.key) == ["r1"])
    }

    @Test func projectChipsShowOnlyWithTwoProjectsAndCountWhatIsOpen() {
        #expect(workBoard(work([item("a"), item("b")]), only: nil).projects.isEmpty)
        let board = workBoard(work([item("a"), item("b", repo: "web"), item("c", repo: "web", tone: "done")]), only: nil)
        #expect(board.projects == [WorkProject(name: "lantern", open: 1), WorkProject(name: "web", open: 1)])
    }

    @Test func aChosenProjectShowsOnlyItsWorkAndOneThatIsGoneShowsEverything() {
        let w = work([item("a"), item("b", repo: "web")])
        #expect(workBoard(w, only: "web").yourMove.map(\.id) == ["b"])
        #expect(workBoard(w, only: "web").only == "web")
        let gone = workBoard(w, only: "fuelfox")
        #expect(gone.only == nil)
        #expect(gone.yourMove.map(\.id) == ["a", "b"])
    }

    @Test func saysWhereThingsStand() {
        #expect(workBoard(work([], looked: false), only: nil).stands == "Your Mac hasn't looked yet: open a project on it to see its work.")
        #expect(workBoard(work([]), only: nil).stands
            == "Nothing open: no pull requests of yours, nothing waiting to be released, no branches left unpushed.")
        #expect(workBoard(work([], issues: true), only: nil).stands
            == "Nothing open: no pull requests of yours, nothing waiting to be released, no branches left unpushed, no issues to start.")
        #expect(workBoard(work([item("w", tone: "wait")]), only: nil).stands == "Nothing needs you right now.")
        #expect(workBoard(work([item("a")]), only: nil).stands == "1 thing needs you.")
        #expect(workBoard(work([item("a"), item("b", tone: "you")]), only: nil).stands == "2 things need you.")
        #expect(workBoard(work([item("a")]), only: nil).needing == 1)
    }
}
