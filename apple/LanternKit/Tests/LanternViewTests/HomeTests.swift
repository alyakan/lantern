import Foundation
import LanternProtocol
import LanternView
import Testing

private func j(_ text: String) -> JSONValue {
    try! JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
}

private func chat(_ slot: String = "a", title: String? = "Release", project: String? = "lantern", status: ChatStatus = .idle, activeAt: Int = 1000,
                  color: String? = nil, preview: String? = nil, role: String? = nil, lead: String? = nil, workflow: RemoteWorkflow? = nil) -> RemoteChat
{
    RemoteChat(activeAt: activeAt, lastSeq: 1, lead: lead, preview: preview, project: project, projectColor: color, role: role, slot: slot, status: status, title: title, workflow: workflow)
}

private func wait(_ id: String = "p1", slot: String = "a", title: String? = nil, tool: String = "Bash", input: String = #"{"command":"ls"}"#, at: Int = 1) -> Waiting {
    Waiting(at: at, chatTitle: title, input: j(input), requestId: id, slot: slot, toolName: tool)
}

@Suite("The Home screen")
struct HomeTests {
    @Test func saysWhatWaitsInCountsByKindAndProjectTheOldestsFirst() {
        let list = cards([
            wait("q", slot: "b", tool: "AskUserQuestion", input: #"{"questions":[{"question":"Which?","header":"W","options":[{"label":"A"}]}]}"#, at: 1),
            wait("a1", at: 2), wait("a2", at: 3), wait("p", tool: "ExitPlanMode", input: #"{"plan":"x"}"#, at: 4),
        ], chats: [chat(), chat("b", project: "fuelfox")])
        #expect(needsSummary(list) == "1 question in fuelfox · 2 approvals in lantern · 1 plan in lantern")
        #expect(needsSummary([]) == "")
    }

    @Test func saysTimesInAFewWords() {
        let now = 10_000_000
        #expect([ago(now - 5000, now: now), ago(now - 4 * 60000, now: now), ago(now - 2 * 3_600_000, now: now), ago(now - 86_400_000, now: now), ago(now - 3 * 86_400_000, now: now)] == ["now", "4 min", "2 h", "1 day", "3 days"])
    }

    @Test func stacksWhatWaitsOldestFirstEachWithItsChatAndWhereItIs() {
        let list = cards([wait("late", slot: "b", title: "Other", at: 9), wait("early", at: 2)], chats: [chat(), chat("b", title: nil, project: nil)])
        #expect(list.map(\.waiting.requestId) == ["early", "late"])
        #expect(list[0].from == "Release, in lantern")
        #expect(list[1].from == "Other")
    }

    @Test func listsWhatNeedsYouFirstThenWorkingThenTheRestWithWhatToSayAtTheRight() {
        let now = 5 * 60000 + 1000
        let r = rows([chat("old", title: "Network tab", status: .asleep, activeAt: 10), chat("now", title: "release", status: .working, activeAt: 1000), chat("idle", title: nil, activeAt: 999), chat("n", status: .needsYou, activeAt: 500)], now: now)
        #expect(r.map(\.slot) == ["n", "now", "idle", "old"])
        #expect(r.map(\.note) == ["Needs you", nil, "5 min", "Asleep"])
        #expect(r[1].initial == "L" && r[1].project == "lantern")
        #expect(r[2].title == "New chat")
    }

    @Test func putsTheNewestFirstWithinEach() {
        let r = rows([
            chat("n1", status: .needsYou, activeAt: 100), chat("n2", status: .needsYou, activeAt: 300),
            chat("w1", status: .working, activeAt: 900), chat("w2", status: .working, activeAt: 500),
            chat("s1", status: .asleep, activeAt: 50), chat("s2", status: .asleep, activeAt: 80), chat("i1", activeAt: 70),
        ], now: 1000, workingSince: ["w1": 400, "w2": 450])
        #expect(r.map(\.slot) == ["n2", "n1", "w2", "w1", "s2", "i1", "s1"])
    }

    @Test func keepsWorkingChatsWhereTheyAreAsTheyWork() {
        let at = { (a1: Int, a2: Int) in rows([chat("w1", status: .working, activeAt: a1), chat("w2", status: .working, activeAt: a2)], now: 9000, workingSince: ["w1": 100, "w2": 200]).map(\.slot) }
        #expect(at(300, 250) == ["w2", "w1"])
        #expect(at(300, 900) == ["w2", "w1"])
        #expect(at(950, 250) == ["w2", "w1"])
    }

    @Test func fallsBackToActivityThenToTheSlotSoTheOrderIsAlwaysTheSame() {
        let a = rows([chat("b", activeAt: 5), chat("a", activeAt: 5)], now: 9000).map(\.slot)
        let b = rows([chat("a", activeAt: 5), chat("b", activeAt: 5)], now: 9000).map(\.slot)
        #expect(a == ["a", "b"])
        #expect(b == a)
        #expect(rows([chat("x", status: .working, activeAt: 10), chat("y", status: .working, activeAt: 20)], now: 9000).map(\.slot) == ["y", "x"])
    }

    @Test func listsChatsUnderTheirProjectsByNameThoseWithNoneLast() {
        let list = rows([
            chat("a1", project: "alpha", activeAt: 100), chat("b1", project: "beta", status: .needsYou, activeAt: 900), chat("n1", project: nil, activeAt: 1000),
            chat("a2", project: "alpha", activeAt: 800), chat("b2", project: "beta", activeAt: 50),
        ], now: 2000)
        let g = groups(list)
        #expect(g.map(\.project) == ["alpha", "beta", ""])
        #expect(g.map { $0.rows.map(\.slot) } == [["a2", "a1"], ["b1", "b2"], ["n1"]])
        #expect(g.map(\.needsYou) == [0, 1, 0])
        #expect(groups([]).isEmpty)
    }

    @Test func aProjectSaysHowManyOfItsChatsWorkAndCarriesItsColour() {
        let list = rows([
            chat("a1", project: "alpha", status: .working, activeAt: 100, color: "#5b5bd6"), chat("a2", project: "alpha", status: .working, activeAt: 200),
            chat("a3", project: "alpha", activeAt: 300), chat("b1", project: "beta", activeAt: 900),
        ], now: 2000, workingSince: ["a1": 50, "a2": 60])
        let g = groups(list)
        #expect(g.map(\.working) == [2, 0])
        #expect(g.map(\.color) == ["#5b5bd6", nil])
        #expect(g.map(\.initial) == ["A", "B"])
    }

    @Test func keepsProjectsInNameOrderWhateverTheirChatsAreDoing() {
        let list = rows([
            chat("a", project: "alpha", status: .working, activeAt: 900), chat("b", project: "beta", activeAt: 990),
            chat("c", project: "charlie", status: .needsYou, activeAt: 100), chat("d", project: "delta", status: .working, activeAt: 500),
            chat("e", project: "echo", status: .needsYou, activeAt: 300), chat("n", project: nil, status: .asleep, activeAt: 10),
        ], now: 2000, workingSince: ["a": 400, "d": 450])
        #expect(groups(list).map(\.project) == ["alpha", "beta", "charlie", "delta", "echo", ""])
        for status in [ChatStatus.idle, .working, .needsYou] {
            let g = groups(rows([chat("a", project: "alpha", status: .working, activeAt: 900), chat("z", project: "zed", status: status, activeAt: 50)], now: 9000, workingSince: ["a": 100, "z": 200]))
            #expect(g.map(\.project) == ["alpha", "zed"])
        }
    }

    @Test func keepsProjectsWhereTheyAreWhateverTheCaseOfTheirNames() {
        let at = { (a: Int, b: Int, c: Int) in groups(rows([chat("1", project: "lantern", activeAt: a), chat("2", project: "Zed", activeAt: b), chat("3", project: "api", activeAt: c)], now: 9000)).map(\.project) }
        #expect(at(1, 2, 3) == ["api", "lantern", "Zed"])
        #expect(at(3, 1, 2) == ["api", "lantern", "Zed"])
        #expect(at(2, 3, 1) == ["api", "lantern", "Zed"])
    }

    @Test func showsAProjectInTheColourTheMacGaveItAndAPlainOneOtherwise() {
        #expect(projectColorOf("#5b5bd6") == "#5b5bd6")
        for bad in [nil, "", "red", "#12345", "#12345g", "5b5bd6", "#5b5bd6aa"] { #expect(projectColorOf(bad) == nil) }
        #expect(projectTint("#5b5bd6") == Tint(bg: "#5b5bd626", fg: "#5b5bd6"))
        #expect(projectTint(nil).fg == "#566272")
        // A light colour's words are darkened on the light page, and a very dark one's lightened on the night one.
        #expect(projectTint("#f5d90a").fg != "#f5d90a")
        #expect(luminance(projectTint("#f5d90a").fg) < 0.3)
        #expect(projectTint("#f5d90a", plain: Tint(bg: "#27313c", fg: "#a7b2bf")).fg == "#f5d90a")
        #expect(luminance(projectTint("#101820", plain: Tint(bg: "#27313c", fg: "#a7b2bf")).fg) > luminance("#101820"))
        let r = rows([chat("a", project: "lantern", color: "#0f8a7e"), chat("b", project: "site", color: "javascript:1")], now: 5000)
        #expect(Dictionary(uniqueKeysWithValues: r.map { ($0.slot, $0.projectColor) }) == ["a": "#0f8a7e", "b": nil])
    }
}

@Suite("A row's preview, time worked and tile")
struct RowTests {
    let now = 10_000_000

    @Test func isTheLineTheMacSentTrimmedAndNoneFromAMacThatSentNothing() {
        #expect(rows([chat(preview: "  The tests pass.  ")], now: now)[0].preview == "The tests pass.")
        #expect(rows([chat()], now: now)[0].preview == nil)
        #expect(rows([chat(preview: "   ")], now: now)[0].preview == nil)
    }

    @Test func saysHowLongAChatHasBeenWorkingOnceItHasBeenAWhile() {
        #expect(rows([chat(status: .working, activeAt: now - 5 * 60000)], now: now)[0].elapsed == "5 min")
        #expect(rows([chat(status: .working, activeAt: now - 10000)], now: now)[0].elapsed == nil)
        #expect(rows([chat("w", status: .working, activeAt: now - 1000)], now: now, workingSince: ["w": now - 3 * 3_600_000])[0].elapsed == "3 h")
        #expect(rows([chat(activeAt: now - 5 * 60000)], now: now)[0].elapsed == nil)
    }

    @Test func putsTheProjectsLetterOnATileAndNeverARoles() {
        #expect(rows([chat(title: "Phone reconnect", project: "lantern")], now: now)[0].initial == "L")
        #expect(rows([chat(title: "Phone reconnect", project: nil)], now: now)[0].initial == "P")
        #expect(rows([chat(title: "x", project: "lantern", role: "Reviewer")], now: now)[0].initial == "L")
    }

    @Test func areShortAtTheRightOfAWorkingChat() {
        #expect(["4 min", "12 min", "3 h", "1 day", "6 days"].map(short) == ["4m", "12m", "3h", "1d", "6d"])
    }

    @Test func sayWhenAFinishedChatWasDone() {
        let cal = Calendar.current
        let at = { (m: Int, d: Int, h: Int, min: Int) in Int(cal.date(from: DateComponents(year: 2026, month: m, day: d, hour: h, minute: min))!.timeIntervalSince1970 * 1000) }
        let now = at(12, 10, 18, 0)
        #expect(doneWhen(at(12, 10, 15, 21), now: now) == "done 15:21")
        #expect(doneWhen(at(12, 8, 9, 5), now: now) == "done Tue")
        #expect(doneWhen(at(11, 3, 9, 5), now: now) == "done 3 Nov")
    }

    @Test func foldsATeamsAgentsUnderItsLead() {
        let r = rows([
            chat("lead", title: "Ship it", workflow: .team), chat("rev", title: "Docs", status: .needsYou, role: "Reviewer", lead: "lead"),
            chat("qa", title: "qa", status: .working, role: "QA", lead: "lead"), chat("lone", title: "Lone agent", lead: "gone"),
        ], now: now)
        #expect(r.map(\.slot) == ["lead", "lone"])
        #expect(r[0].team?.agents.map(\.slot) == ["rev", "qa"])
        #expect(r[0].note == "Needs you" && r[0].rank == 0)
        #expect(r[0].team?.agents.first?.title == "Docs")
        #expect(teamSummary(r[0].team!) == "2 threads · 1 needs you · 1 working")
    }

    @Test func foldsAChatsThreadsUnderItWhenTheMacNoLongerSaysTeam() {
        // A Mac with threads says Chat for the chat that started them: that it has threads is what makes it their lead.
        let list = [chat("main", title: "Split it"), chat("w1", title: "Part one", status: .working, lead: "main"), chat("plain")]
        let r = rows(list, now: now)
        #expect(r.first { $0.slot == "main" }?.teamKind == .lead)
        #expect(r.first { $0.slot == "plain" }?.teamKind == nil)
        #expect(teamKindOf(list[0], in: list) == .lead)
        #expect(teamKindOf(list[1], in: list) == .agent)
        #expect(teamKindOf(list[2], in: list) == nil)
        // An older Mac's Team still counts, threads or not.
        #expect(teamKindOf(chat("old", workflow: .team), in: []) == .lead)
    }

    @Test func callsAnUntitledChatANewChatEvenOnAnOlderMacsTeam() {
        #expect(rows([chat("t", title: nil, workflow: .team)], now: now)[0].title == "New chat")
    }

    @Test func saysHowAChatsThreadsStandAsTheMacsLineDoes() {
        let row = { (s: ChatStatus) in rows([chat("x", status: s)], now: now)[0] }
        #expect(teamSummary(Team(agents: [row(.working)], working: 1, needsYou: 0)) == "1 thread · working")
        #expect(teamSummary(Team(agents: [row(.idle), row(.idle), row(.idle)], working: 0, needsYou: 0)) == "3 threads · all idle")
        #expect(teamSummary(Team(agents: [row(.needsYou), row(.working), row(.working)], working: 2, needsYou: 1)) == "3 threads · 1 needs you · 2 working")
        #expect(teamSummary(Team(agents: [row(.needsYou), row(.needsYou)], working: 0, needsYou: 2)) == "2 threads · 2 need you")
    }
}

@Suite("The labelled stretches of the recent list")
struct SectionTests {
    let now = 10_000_000

    @Test func arePinnedFirstThenWorkingThenEarlier() {
        let list = rows([chat("n", status: .needsYou), chat("w", status: .working), chat("i"), chat("p", status: .asleep, activeAt: 1), chat("z", activeAt: 5)], now: now, pins: ["p"])
        #expect(sections(list).map(\.label) == ["Pinned", "Working", "Earlier"])
        #expect(sections(list).map { $0.rows.map(\.slot) } == [["p"], ["n", "w"], ["i", "z"]])
    }

    @Test func keepsAsleepAndStoppedChatsInEarlierTheMostRecentFirst() {
        let parts = sections(rows([chat("a", status: .asleep, activeAt: 10), chat("i", activeAt: 1), chat("b", status: .asleep, activeAt: 20), chat("e", status: .ended, activeAt: 2)], now: now))
        #expect(parts.map(\.label) == ["Earlier"])
        #expect(parts[0].rows.map(\.slot) == ["b", "a", "e", "i"])
    }

    @Test func isOneStretchWhenEveryChatIsAlike() {
        #expect(sections(rows([chat("a"), chat("b")], now: now)).map(\.key) == [.earlier])
        #expect(sections([]).isEmpty)
    }
}

@Suite("Which chats answer a search")
struct SearchTests {
    private func row(_ c: RemoteChat) -> Row {
        rows([c], now: 10_000_000)[0]
    }

    @Test func isEveryWordAnywhereInTheTitleProjectOrPreview() {
        let r = row(chat(title: "Storage audit", project: "network-monitor", preview: "Bash npm test"))
        #expect(matches(r, "storage"))
        #expect(matches(r, "AUDIT monitor"))
        #expect(matches(r, "npm"))
        #expect(!matches(r, "storage zebra"))
    }

    @Test func isEveryChatWhenNothingIsTyped() {
        #expect(matches(row(chat()), ""))
        #expect(matches(row(chat()), "   "))
    }

    @Test func copesWithAChatThatHasNoProjectOrPreview() {
        #expect(matches(row(chat(project: nil)), "release"))
        #expect(!matches(row(chat(project: nil)), "nil"))
    }
}

@Suite("Unread")
struct UnreadTests {
    @Test func isAWaitingChatThatMovedOnSinceItWasLastShown() {
        #expect(!isUnread(chat(activeAt: 50), seen: nil))
        #expect(isUnread(chat(activeAt: 50), seen: [:]))
        #expect(!isUnread(chat(activeAt: 50), seen: ["a": 50]))
        #expect(isUnread(chat(activeAt: 51), seen: ["a": 50]))
        #expect(!isUnread(chat(status: .working, activeAt: 51), seen: ["a": 50]))
    }
}

@Suite("A chat's grey line under its title, in a project's card")
struct StandingLineTests {
    private let now = 1_000_000_000
    private func one(_ c: RemoteChat) -> Row { rows([c], now: now)[0] }

    @Test func aWorkingChatSaysWhatItIsDoingInLowerCaseOrThatItWorks() {
        #expect(standingLine(one(chat(status: .working, activeAt: now, preview: "Editing 3 files")), now: now) == "editing 3 files")
        #expect(standingLine(one(chat(status: .working, activeAt: now)), now: now) == "working")
    }

    @Test func aChatThatNeedsYouSaysSo() {
        #expect(standingLine(one(chat(status: .needsYou, activeAt: now, preview: "Run npm test?")), now: now) == "needs you")
    }

    @Test func aQuietChatSaysWhenItWasDoneAndAnAsleepOrStoppedOneSaysThat() {
        #expect(standingLine(one(chat(status: .idle, activeAt: now)), now: now).hasPrefix("done "))
        #expect(standingLine(one(chat(status: .asleep, activeAt: now)), now: now) == "asleep")
        #expect(standingLine(one(chat(status: .ended, activeAt: now)), now: now) == "stopped")
    }
}

@Suite("Home's Needs you card: the oldest thing waiting, large")
struct HeroTests {
    @Test func nothingWaitingIsNoCard() {
        #expect(heroOf([]) == nil)
    }

    @Test func aCommandSaysWhatItIsForWithTheCommandUnderItAndCanBeAllowedThere() throws {
        let list = cards([wait("a1", input: #"{"command":"npm test","description":"Run npm test in mobile/ to check the reconnect fix?"}"#, at: 1)],
                         chats: [chat(title: "Phone reconnect after sleep")])
        let h = try #require(heroOf(list))
        #expect(h.kicker == "Needs you · lantern")
        #expect(h.title == "Phone reconnect after sleep")
        #expect(h.ask == "Run npm test in mobile/ to check the reconnect fix?")
        #expect(h.code == "npm test")
        #expect(h.allows)
        #expect(h.more == nil)
        #expect(h.slot == "a" && h.requestId == "a1")
    }

    @Test func aCardOfVersionsIsLookedAtInItsSheetNeverAllowedOnHome() throws {
        let list = cards([wait("v1", tool: "Variations", input: #"{"title":"Readiness card","variations":[{"label":"A"},{"label":"B"}]}"#)], chats: [chat()])
        let h = try #require(heroOf(list))
        #expect(h.ask == "Pick a version: Readiness card")
        #expect(!h.allows, "an Allow is no pick: the Mac would refuse it")
        #expect(h.code == nil)
        let knobs = try #require(heroOf(cards([wait("k1", tool: "Knobs", input: #"{"title":"Readiness card"}"#)], chats: [chat()])))
        #expect(!knobs.allows)
    }

    @Test func aQuestionAsksItAndIsAnsweredInItsSheet() throws {
        let list = cards([wait("q", tool: "AskUserQuestion", input: #"{"questions":[{"question":"Which way?","header":"W","options":[{"label":"A"}]}]}"#)],
                         chats: [chat(project: "fuelfox")])
        let h = try #require(heroOf(list))
        #expect(h.kicker == "Needs you · fuelfox")
        #expect(h.ask == "Which way?")
        #expect(h.code == nil)
        #expect(!h.allows)
    }

    @Test func anApprovalSaysWhatItApprovesAndWhyInWords() throws {
        let list = cards([wait("ap", tool: "Approval", input: #"{"action":"push the branch","details":"It goes to origin."}"#)], chats: [chat()])
        let h = try #require(heroOf(list))
        #expect(h.ask == "Approve push the branch?")
        #expect(h.note == "It goes to origin.")
        #expect(h.code == nil)
        #expect(h.allows)
    }

    @Test func showsTheOldestAndCountsTheRest() throws {
        let list = cards([wait("b", at: 5), wait("a", slot: "b", at: 1), wait("c", at: 9)], chats: [chat(), chat("b", title: "Older", project: "fuelfox")])
        let h = try #require(heroOf(list))
        #expect(h.requestId == "a" && h.title == "Older")
        #expect(h.more == "2 more need you")
        #expect(heroOf(Array(list.prefix(2)))?.more == "1 more needs you")
    }

    @Test func aThreadThatNeedsYouNamesTheChatThatStartedIt() throws {
        let chats = [chat("main", title: "Split the login work"), chat("w1", title: "Sync layer", lead: "main")]
        let h = try #require(heroOf(cards([wait("t", slot: "w1")], chats: chats)))
        #expect(h.title == "Sync layer")
        #expect(h.thread == "Thread in Split the login work")
        #expect(h.slot == "w1")
        // A chat that isn't a thread, and a thread whose chat isn't open, say nothing of the kind.
        #expect(try #require(heroOf(cards([wait()], chats: [chat()]))).thread == nil)
        #expect(try #require(heroOf(cards([wait("t", slot: "w1")], chats: [chats[1]]))).thread == nil)
    }

    @Test func aChatWithNoProjectSaysOnlyThatItNeedsYou() throws {
        let h = try #require(heroOf(cards([wait()], chats: [chat(project: nil)])))
        #expect(h.kicker == "Needs you")
    }

    /// Inside a project the card holds only that project's, and doesn't name it (its name is the page's title).
    @Test func aProjectsCardShowsOnlyWhatWaitsInIt() throws {
        let list = cards([wait("f", slot: "b", at: 1), wait("l1", at: 2), wait("l2", at: 3)],
                         chats: [chat(title: "Reconnect"), chat("b", title: "Plant badges", project: "fuelfox")])
        let h = try #require(heroOf(list, in: "lantern"))
        #expect(h.requestId == "l1" && h.title == "Reconnect")
        #expect(h.kicker == "Needs you")
        #expect(h.more == "1 more needs you")
        #expect(heroOf(list, in: "rayak") == nil)
    }

    /// On the iPad, the open chat docks its own ask in its box: the card beside it shows the next one, and doesn't count it.
    @Test func skipsWhatTheOpenChatAlreadyAsksInItsBox() throws {
        let waiting = [wait("a1", at: 1), wait("b1", slot: "b", at: 2), wait("b2", slot: "b", at: 3)]
        let chats = [chat(title: "Reconnect"), chat("b", title: "Plant badges")]
        let shown = askedIn("a", waiting: waiting, chats: chats)
        #expect(shown == ["a1"])
        let h = try #require(heroOf(cards(waiting, chats: chats), skipping: shown))
        #expect(h.requestId == "b1")
        #expect(h.more == "1 more needs you")
        // When all that waits is the open chat's, there is no card.
        #expect(heroOf(cards([wait("a1")], chats: chats), skipping: askedIn("a", waiting: [wait("a1")], chats: chats)) == nil)
        #expect(askedIn(nil, waiting: waiting, chats: chats).isEmpty)
    }

    /// A thread's question docks in its lead's chat when the lead has nothing of its own docked there.
    @Test func skipsTheThreadQuestionDockedInTheOpenLead() {
        let ask = #"{"questions":[{"question":"Which way?","header":"W","options":[{"label":"A"}]}]}"#
        let chats = [chat("main", title: "Split the login work"), chat("w1", title: "Sync layer", lead: "main")]
        let question = wait("t", slot: "w1", tool: "AskUserQuestion", input: ask, at: 1)
        #expect(askedIn("main", waiting: [question], chats: chats) == ["t"])
        // The lead's own question docks instead, so the thread's stays on the card.
        let own = wait("m", slot: "main", tool: "AskUserQuestion", input: ask, at: 2)
        #expect(askedIn("main", waiting: [question, own], chats: chats) == ["m"])
    }
}

@Suite("The calm card, when nothing needs you")
struct CalmTests {
    private let list = [
        chat("b", title: "Native app: chats list", status: .working, activeAt: 8000, preview: "Writing HomeView.swift"),
        chat("c", title: "Arabic date picker", project: "rayak", status: .working, activeAt: 7000, preview: "Running the tests"),
        chat("d", title: "Release 0.1.170", activeAt: 5000),
        chat("e", title: "Older", activeAt: 3000),
        chat("f", title: "Asleep since the Mac started", project: "rayak", activeAt: 0),
    ]

    @Test func homeSaysWhatWorksWhereAndWhatFinishedLast() {
        let c = calmOf(rows(list, now: 9000))
        #expect(c.kicker == "All clear · 2 working")
        #expect(c.title == "Nothing needs you")
        #expect(c.running.map(\.title) == ["Native app: chats list", "Arabic date picker"])
        #expect(c.running.map(\.line) == ["lantern · Writing HomeView.swift", "rayak · Running the tests"])
        #expect(c.last?.title == "Release 0.1.170")
        #expect(c.last?.at == 5000)
    }

    @Test func aProjectsCalmCardHoldsOnlyItsChats() {
        let c = calmOf(rows(list, now: 9000), in: "rayak")
        #expect(c.kicker == "All clear · 1 working")
        #expect(c.title == "Nothing needs you here")
        #expect(c.running.map(\.line) == ["Running the tests"])
        // A chat the Mac has no time for didn't finish at any time it can say.
        #expect(c.last == nil)
    }

    @Test func aChatThatWentToSleepStillFinishedWhenItSays() {
        let c = calmOf(rows([chat("s", title: "Storage audit", status: .asleep, activeAt: 4000)], now: 9000))
        #expect(c.last?.title == "Storage audit")
    }

    @Test func nothingWorkingIsAllClear() {
        let c = calmOf(rows([chat("d", title: "Release 0.1.170", activeAt: 5000)], now: 9000))
        #expect(c.kicker == "All clear")
        #expect(c.running.isEmpty)
        #expect(c.more == 0)
    }

    @Test func whatNeedsYouBesideTheCardMakesItNothingElse() {
        let c = calmOf(rows(list, now: 9000), elsewhere: true)
        #expect(c.kicker == "All else clear · 2 working")
        #expect(c.title == "Nothing else needs you")
        #expect(calmOf(rows(list, now: 9000), in: "rayak", elsewhere: true).title == "Nothing else needs you here")
        #expect(calmOf(rows([chat("d")], now: 9000), elsewhere: true).kicker == "All else clear")
    }

    @Test func showsThreeAtWorkAndCountsTheRest() {
        let five = (1 ... 5).map { chat("w\($0)", title: "W\($0)", status: .working, activeAt: $0) }
        let c = calmOf(rows(five, now: 9000))
        #expect(c.running.count == 3)
        #expect(c.more == 2)
    }
}

@Suite("A project's row on Home")
struct ProjectRowTests {
    /// The Mac gives a chat asleep since it started no time (0): that is not 1 January 1970.
    @Test func aTimeTheMacDoesNotKnowShowsNothing() {
        #expect(shortWhen(0, now: 1_765_620_000_000) == nil)
        #expect(shortWhen(1_765_620_000_000 - 60_000, now: 1_765_620_000_000) != nil)
        #expect(shortWhen(1_765_620_000_000 - 60_000, now: 1_765_620_000_000)?.hasPrefix("done") == false)
    }

    @Test func saysWhatNeedsYouThenWhatWorksThenItsLatestChat() {
        let g = groups(rows([
            chat("a", project: "lantern", status: .needsYou), chat("b", project: "lantern", status: .working), chat("c", project: "lantern", status: .working),
            chat("d", title: "Plant badges", project: "fuelfox", activeAt: 2000), chat("e", title: "Older", project: "fuelfox"),
            chat("f", title: "Qibla", project: "solo"),
            chat("g", title: "Date picker", project: "rayak", status: .working, preview: "Running the tests"), chat("h", project: "rayak"),
        ], now: 9000, seen: ["d": 1000, "e": 5000, "f": 5000, "h": 5000]))
        #expect(g.map { projectLine($0) } == [
            ProjectLine(text: "Plant badges · 1 new · 2 chats", tone: .plain),
            ProjectLine(text: "1 needs you · 2 working", tone: .needsYou),
            ProjectLine(text: "Running the tests", tone: .working),
            ProjectLine(text: "Qibla", tone: .plain),
        ])
    }

    @Test func aTeamsAgentsThatNeedYouCount() {
        let g = groups(rows([chat("lead", project: "lantern", workflow: .team), chat("x", project: "lantern", status: .needsYou, lead: "lead"), chat("y", project: "lantern", status: .needsYou, lead: "lead")], now: 9000))
        #expect(projectLine(g[0]).text == "2 need you")
    }

    @Test func twoAtWorkAreCounted() {
        let g = groups(rows([chat("a", status: .working, preview: "One"), chat("b", status: .working, preview: "Two")], now: 9000))
        #expect(projectLine(g[0]) == ProjectLine(text: "2 working", tone: .working))
    }

    @Test func knowsWhenItsLatestChatLastMoved() {
        let g = groups(rows([chat("a", project: "lantern", activeAt: 300), chat("b", project: "lantern", activeAt: 700), chat("c", project: "api", activeAt: 50)], now: 9000))
        #expect(g.map(\.latestAt) == [50, 700])
    }
}
