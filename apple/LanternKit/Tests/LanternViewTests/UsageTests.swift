import Foundation
import LanternProtocol
import LanternSync
import LanternView
import Testing

private let utc: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "UTC")!
    return c
}()

@Suite struct UsageWordsTests {
    @Test func aTimeIsHoursAndMinutesOrSoon() {
        let now = 1_800_000_000_000
        #expect(untilText(1_800_000_000 + 35 * 60, now: now) == "35 min")
        #expect(untilText(1_800_000_000 + 120 * 60, now: now) == "2 h")
        #expect(untilText(1_800_000_000 + 130 * 60, now: now) == "2 h 10 min")
        #expect(untilText(1_800_000_000 - 5, now: now) == "soon")
    }

    @Test func aDayIsTodayTomorrowOrItsName() {
        // 2026-10-22 12:00 UTC is a Thursday.
        let now = Int(Date(timeIntervalSince1970: 1_792_670_400).timeIntervalSince1970 * 1000)
        #expect(whenText(1_792_670_400 + 3600, now: now, calendar: utc) == "today 13:00")
        #expect(whenText(1_792_670_400 + 22 * 3600, now: now, calendar: utc) == "tomorrow 10:00")
        #expect(whenText(1_792_670_400 + 3 * 86400, now: now, calendar: utc) == "Sun 12:00")
    }
}

@Suite struct WeekPaceTests {
    static let day = 24 * 3600
    static let reset = 1_800_000_000
    /// `days` into the week, in ms.
    static func at(_ days: Double) -> Int { Int((Double(reset - 7 * day) + days * Double(day)) * 1000) }

    @Test func carriesThePaceOnToWhenItRunsOutAndWhereItIsByTheReset() throws {
        let f = try #require(weekForecast(used: 0.7, resetsAt: Self.reset, now: Self.at(3.5)))
        #expect(abs(f.byReset - 1.4) < 1e-6)
        #expect(abs(try #require(f.runsOutAt) - Double(Self.reset - 7 * Self.day + 5 * Self.day)) < 1)
        #expect(weekForecast(used: 0.3, resetsAt: Self.reset, now: Self.at(3.5))?.runsOutAt == nil)
    }

    @Test func makesNoForecastTooEarlyFromNothingFromNoResetOrAfterIt() {
        #expect(weekForecast(used: 0.2, resetsAt: Self.reset, now: Self.at(0.1)) == nil)
        #expect(weekForecast(used: 0, resetsAt: Self.reset, now: Self.at(3)) == nil)
        #expect(weekForecast(used: 0.5, resetsAt: nil, now: Self.at(3)) == nil)
        #expect(weekForecast(used: 0.5, resetsAt: Self.reset, now: (Self.reset + 10) * 1000) == nil)
    }

    @Test func saysItInWordsAmberWhenItRunsOutRedAtTheLimit() {
        let out = weekOf(used: 0.7, resetsAt: Self.reset, now: Self.at(3.5), calendar: utc)
        #expect(out.percent == 70 && out.tone == .warn)
        #expect(out.short.hasPrefix("Out "))
        #expect(out.sentence.hasPrefix("70% of the weekly limit used. At this pace it runs out "))
        #expect(out.sentence.contains(", before it resets "))
        let calm = weekOf(used: 0.3, resetsAt: Self.reset, now: Self.at(3.5), calendar: utc)
        #expect(calm.percent == 30 && calm.short == "On pace for 60%" && calm.tone == .ok)
        #expect(weekOf(used: 0.2, resetsAt: Self.reset, now: Self.at(0.1), calendar: utc).sentence.contains("Too early in the week to tell"))
        let full = weekOf(used: 1, resetsAt: Self.reset, now: Self.at(4), calendar: utc)
        #expect(full.percent == 100 && full.tone == .stop)
        let unknown = weekOf(used: 0.4, resetsAt: nil, now: Self.at(4), calendar: utc)
        #expect(unknown.percent == 40 && unknown.short == "" && unknown.sentence == "40% of the weekly limit used.")
        #expect(weekOf(used: 0.85, resetsAt: Self.reset, now: Self.at(6.9), calendar: utc).tone == .warn)
    }
}

@Suite struct UsageWindowTests {
    static let now = 1_792_670_400_000
    static func at(_ minutes: Int) -> Int { now / 1000 + minutes * 60 }

    @Test func aSessionSaysHowLongUntilItResets() {
        let w = windowOf(UsageWindow(label: "Session", minutes: 300, resetsAt: Self.at(130), used: 0.42), now: Self.now, calendar: utc)
        #expect(w == WindowView(title: "Session", percent: 42, note: "Five-hour window · resets in 2 h 10 min", short: "Resets in 2 h 10 min", tone: .ok))
    }

    @Test func aWeekSaysWhereThePaceLeads() {
        let w = windowOf(UsageWindow(label: "Week", minutes: 10080, resetsAt: Self.at(3 * 24 * 60), used: 0.3), now: Self.now, calendar: utc)
        #expect(w.title == "Weekly limit")
        #expect(w.note.contains("pace") || w.note.contains("resets"))
    }

    @Test func anotherWindowKeepsItsLabelAndSaysTheDayWhenItIsFar() {
        let w = windowOf(UsageWindow(label: "2 hours", minutes: 120, resetsAt: Self.at(30 * 60), used: 0.85), now: Self.now, calendar: utc)
        #expect(w.title == "2 hours")
        #expect(w.tone == .warn)
        #expect(w.note == "Resets tomorrow 18:00")
    }

    @Test func isRedAtTheLimitAndSaysNoResetItWasntTold() {
        #expect(windowOf(UsageWindow(label: "Session", minutes: 300, resetsAt: nil, used: 1), now: Self.now) == WindowView(title: "Session", percent: 100, note: "", short: "", tone: .stop))
    }

    @Test func aProviderWithGroupsNamesEachByItsModels() {
        let titles = ["Gemini · Week", "Gemini · 5 hours"].enumerated().map { i, label in
            windowOf(UsageWindow(label: label, minutes: i == 0 ? 10080 : 300, resetsAt: nil, used: 0.2), now: Self.now).title
        }
        #expect(titles == ["Gemini weekly limit", "Gemini session"])
        #expect(windowOf(UsageWindow(label: "5 hours", minutes: 300, resetsAt: nil, used: 0.2), now: Self.now).title == "Session")
    }
}

@Suite struct ProviderUsageTests {
    static let now = 1_793_793_600_000
    static func at(_ hours: Double) -> Int { now / 1000 + Int(hours * 3600) }

    @Test func keepsALiveWeekWhenTheSessionIsOverAndAReportedZero() {
        let reading = claudeUsage(PlanUsage(used: 1, resetsAt: 1, status: "rejected", week: .init(used: 0.95, resetsAt: 100)))
        #expect(currentUsageWindows(reading, now: 2000).map(\.label) == ["Week"])
        #expect(currentUsageWindows(claudeUsage(nil), now: 0).isEmpty)
        #expect(currentUsageWindows(claudeUsage(PlanUsage(used: 0, resetsAt: nil, status: "allowed")), now: 0).first?.used == 0)
    }

    @Test func nothingSaidIsNoTightest() {
        #expect(tightest(plan: nil, providers: [:], now: Self.now) == nil)
    }

    @Test func aWeekRunningOutOnPaceComesBeforeAFullerSessionThatWont() throws {
        let plan = PlanUsage(used: 0.78, resetsAt: Self.at(2), status: "allowed", week: .init(used: 0.7, resetsAt: Self.at(72)))
        let t = try #require(tightest(plan: plan, providers: [:], now: Self.now))
        #expect(t.provider == "Claude")
        #expect(t.window.minutes == 10080)
        #expect(t.view.tone == .warn)
        #expect(tightestText(t).hasPrefix("Claude weekly limit 70% used, out "))
    }

    @Test func aLimitReachedOnAnyProviderComesFirst() throws {
        let plan = PlanUsage(used: 0.9, resetsAt: Self.at(2), status: "allowed")
        let codex = ProviderUsage(provider: "codex", updatedAt: 1, windows: [UsageWindow(label: "5 hours", minutes: 300, resetsAt: Self.at(1), used: 1)])
        let t = try #require(tightest(plan: plan, providers: ["codex": codex], now: Self.now))
        #expect(t.provider == "Codex")
        #expect(tightestText(t) == "Codex session limit reached, resets in 1 h")
    }

    @Test func otherwiseTheFullest() throws {
        let plan = PlanUsage(used: 0.3, resetsAt: Self.at(2), status: "allowed")
        let codex = ProviderUsage(provider: "codex", updatedAt: 1, windows: [UsageWindow(label: "5 hours", minutes: 300, resetsAt: Self.at(3), used: 0.5)])
        let t = try #require(tightest(plan: plan, providers: ["codex": codex], now: Self.now))
        #expect(t.provider == "Codex" && t.view.tone == .ok && t.view.percent == 50)
    }

    @Test func aDefaultLoginThatIsUnseenIsNoReading() {
        let plan = PlanUsage(used: 0, resetsAt: nil, status: "", defaultUnseen: true)
        #expect(claudeUsage(plan) == nil)
    }

    @Test func theHeadsLimitCountsTheOtherClaudeAccounts() throws {
        let work = RemoteAccountPlan(id: "work", name: "Work", resetsAt: Self.at(2), used: 0.2, weekResetsAt: Self.at(30), weekUsed: 0.86)
        let plan = PlanUsage(used: 0, resetsAt: nil, status: "", accounts: [work], defaultUnseen: true)
        let t = try #require(tightest(plan: plan, providers: [:], now: Self.now))
        #expect(t.provider == "Claude")
        #expect(t.view.percent == 86)
    }

    @Test func anotherAccountReadsLikeAnyProvider() {
        let a = RemoteAccountPlan(id: "work", name: "Work", resetsAt: Self.at(2), used: 0.4, weekResetsAt: nil, weekUsed: nil)
        #expect(accountUsage(a).windows.map(\.label) == ["Session"])
    }

    @Test func aChatReadsTheLimitsOfWhatItRunsOn() {
        let work = RemoteAccountPlan(id: "work", name: "Work", resetsAt: Self.at(2), used: 0.4, weekResetsAt: nil, weekUsed: nil)
        let plan = PlanUsage(used: 0.1, resetsAt: Self.at(2), status: "allowed", accounts: [work])
        let codex = ProviderUsage(provider: "codex", updatedAt: 1, windows: [UsageWindow(label: "5 hours", minutes: 300, resetsAt: Self.at(3), used: 0.5)])
        #expect(chatUsage(provider: nil, account: nil, plan: plan, providers: ["codex": codex])?.windows.first?.used == 0.1)
        // A chat on another Claude account counts that account's limits, not the default login's.
        #expect(chatUsage(provider: nil, account: "work", plan: plan, providers: [:])?.windows.first?.used == 0.4)
        #expect(chatUsage(provider: "Codex", account: nil, plan: plan, providers: ["codex": codex]) == codex)
        #expect(chatUsage(provider: "Gemini", account: nil, plan: plan, providers: ["codex": codex]) == nil)
    }

    @Test func aLimitsShortLineInTheBoardsWords() {
        #expect(paceWords("Out Thu 18:20") == "runs out Thu at this pace")
        #expect(paceWords("Out in 3 h") == "runs out in 3 h at this pace")
        #expect(paceWords("On pace for 64%") == "on pace")
        #expect(paceWords("Resets in 2 h") == "resets in 2 h")
        #expect(paceWords("") == "")
    }
}
