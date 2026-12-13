import Foundation
import LanternProtocol
import LanternSync

/// How near its end a limit is: fine, amber (nearly full, or running out before it resets at this pace), red (at it).
public enum UsageTone: Int, Sendable, Comparable {
    case ok, warn, stop
    public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
}

/// How long until `at` (unix seconds) in the two biggest units that matter: "2 h 10 min", "35 min", "soon". `now` in ms.
public func untilText(_ at: Int, now: Int) -> String {
    let minutes = Int((Double(at * 1000 - now) / 60000).rounded())
    if minutes <= 1 { return "soon" }
    if minutes < 60 { return "\(minutes) min" }
    let h = minutes / 60, m = minutes % 60
    return m == 0 ? "\(h) h" : "\(h) h \(m) min"
}

/// "today 18:20", "tomorrow 09:00", "Thu 18:20" (24-hour).
public func whenText(_ unixSecs: Int, now: Int, calendar: Calendar = .current) -> String {
    let at = Date(timeIntervalSince1970: TimeInterval(unixSecs))
    let parts = calendar.dateComponents([.hour, .minute, .weekday], from: at)
    let clock = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: Date(timeIntervalSince1970: TimeInterval(now) / 1000)), to: calendar.startOfDay(for: at)).day ?? 0
    if days == 0 { return "today \(clock)" }
    if days == 1 { return "tomorrow \(clock)" }
    let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    return "\(names[((parts.weekday ?? 1) - 1) % 7]) \(clock)"
}

public struct WeekForecast: Equatable, Sendable {
    /// Unix seconds the limit is reached at this pace, only when that is before the window resets.
    public var runsOutAt: Double?
    /// Where the pace leads by the reset: 1 is the limit.
    public var byReset: Double
}

private let weekSecs = 7.0 * 24 * 3600
/// Less of the window than this has gone and a pace means nothing (the first hours of a week would say it ends in a day).
private let minElapsedSecs = 6.0 * 3600

/// The pace so far (what is used over how long the window has run) carried on to the end of the window.
public func weekForecast(used: Double, resetsAt: Int?, now: Int) -> WeekForecast? {
    guard let resetsAt, used > 0 else { return nil }
    let at = Double(now) / 1000
    let start = Double(resetsAt) - weekSecs
    let gone = min(at - start, weekSecs)
    if Double(resetsAt) <= at || gone < minElapsedSecs { return nil }
    let rate = used / gone
    let byReset = rate * weekSecs
    if used >= 1 { return WeekForecast(runsOutAt: at, byReset: byReset) }
    return WeekForecast(runsOutAt: byReset >= 1 ? start + 1 / rate : nil, byReset: byReset)
}

public struct WeekView: Equatable, Sendable {
    public var percent: Int
    /// "Out Thu 18:20", "On pace for 60%", "Resets Fri 09:00", "Limit reached", or "".
    public var short: String
    /// The same in a sentence.
    public var sentence: String
    public var tone: UsageTone
}

private func wholePercent(_ used: Double) -> Int { max(0, min(100, Int((used * 100).rounded()))) }

/// The weekly window in words: how much is used and where the pace so far leads.
public func weekOf(used: Double, resetsAt: Int?, now: Int, calendar: Calendar = .current) -> WeekView {
    let percent = wholePercent(used)
    let reset = resetsAt.flatMap { $0 * 1000 > now ? whenText($0, now: now, calendar: calendar) : nil }
    if used >= 1 {
        return WeekView(percent: percent, short: reset.map { "Resets \($0)" } ?? "Limit reached",
                        sentence: "Weekly limit reached." + (reset.map { " It resets \($0)." } ?? ""), tone: .stop)
    }
    let f = weekForecast(used: used, resetsAt: resetsAt, now: now)
    let head = "\(percent)% of the weekly limit used."
    if let out = f?.runsOutAt {
        let when = whenText(Int(out), now: now, calendar: calendar)
        return WeekView(percent: percent, short: "Out \(when)",
                        sentence: "\(head) At this pace it runs out \(when)" + (reset.map { ", before it resets \($0)" } ?? "") + ".", tone: .warn)
    }
    let tone: UsageTone = percent >= 80 ? .warn : .ok
    if let f {
        let pace = Int((f.byReset * 100).rounded())
        return WeekView(percent: percent, short: "On pace for \(pace)%",
                        sentence: "\(head) At this pace about \(pace)% will be used by the reset" + (reset.map { " (\($0))" } ?? "") + ".", tone: tone)
    }
    let early = used > 0 && reset != nil ? " Too early in the week to tell where it is heading." : ""
    return WeekView(percent: percent, short: reset.map { "Resets \($0)" } ?? "",
                    sentence: head + (reset.map { " It resets \($0)." } ?? "") + early, tone: tone)
}

/// One of a provider's limits in words.
public struct WindowView: Equatable, Sendable {
    /// "Session", "Weekly limit" (after its models' name where a provider gives one: "Gemini session"), or the window's own label.
    public var title: String
    public var percent: Int
    /// When it resets, in words ("Five-hour window · resets in 2 h 10 min"), or "".
    public var note: String
    /// The same for one line: "Resets in 2 h 10 min", "Out Thu 18:20", or "".
    public var short: String
    public var tone: UsageTone

    public init(title: String, percent: Int, note: String, short: String, tone: UsageTone) {
        self.title = title
        self.percent = percent
        self.note = note
        self.short = short
        self.tone = tone
    }
}

/// A limit as the session and weekly rows say it: a five-hour window counts down to its reset, a week says where the pace leads,
/// any other says how long until it resets, or the day once that is more than a day away.
public func windowOf(_ w: UsageWindow, now: Int, calendar: Calendar = .current) -> WindowView {
    let percent = wholePercent(w.used)
    let tone: UsageTone = percent >= 100 ? .stop : percent >= 80 ? .warn : .ok
    let resets = w.resetsAt.flatMap { $0 * 1000 > now ? $0 : nil }
    // A provider whose groups of models have limits of their own names each window by them ("Gemini · Week").
    let group = w.label.range(of: " · ").map { String(w.label[..<$0.lowerBound]) }
    let named = { (title: String) in group.map { "\($0) \(title.prefix(1).lowercased())\(title.dropFirst())" } ?? title }
    if w.minutes == 10080 {
        let week = weekOf(used: w.used, resetsAt: resets, now: now, calendar: calendar)
        var note = week.sentence
        for lead in ["\(week.percent)% of the weekly limit used. ", "Weekly limit reached. ", "Weekly limit reached."] where note.hasPrefix(lead) {
            note = String(note.dropFirst(lead.count))
            break
        }
        return WindowView(title: named("Weekly limit"), percent: percent, note: note, short: week.short == "Limit reached" ? "" : week.short, tone: week.tone)
    }
    var when = ""
    if let resets {
        when = (resets * 1000 - now) < 24 * 3600 * 1000 ? "resets in \(untilText(resets, now: now))" : "resets \(whenText(resets, now: now, calendar: calendar))"
    }
    let short = when.isEmpty ? "" : when.prefix(1).uppercased() + when.dropFirst()
    if w.minutes == 300 {
        return WindowView(title: named("Session"), percent: percent, note: when.isEmpty ? "" : "Five-hour window · \(when)", short: short, tone: tone)
    }
    return WindowView(title: w.label, percent: percent, note: short, short: short, tone: tone)
}

/// Claude's two windows as a reading like any provider's.
public func claudeUsage(_ plan: PlanUsage?) -> ProviderUsage? {
    // A default login that hasn't said its limits has none to show (not a made-up 0%).
    guard let plan, !plan.defaultUnseen else { return nil }
    var windows = [UsageWindow(label: "Session", minutes: 300, resetsAt: plan.resetsAt, used: plan.used)]
    if let week = plan.week { windows.append(UsageWindow(label: "Week", minutes: 10080, resetsAt: week.resetsAt, used: week.used)) }
    return ProviderUsage(provider: "claude", updatedAt: plan.updatedAt ?? 0, windows: windows)
}

/// Another Claude account's limits as a reading like any provider's.
public func accountUsage(_ a: RemoteAccountPlan) -> ProviderUsage {
    var windows: [UsageWindow] = []
    if let used = a.used { windows.append(UsageWindow(label: "Session", minutes: 300, resetsAt: a.resetsAt, used: used)) }
    if let used = a.weekUsed { windows.append(UsageWindow(label: "Week", minutes: 10080, resetsAt: a.weekResetsAt, used: used)) }
    return ProviderUsage(provider: "claude", updatedAt: 0, windows: windows)
}

/// The windows still running: one past its reset is unknown until the provider says again.
public func currentUsageWindows(_ reading: ProviderUsage?, now: Int) -> [UsageWindow] {
    (reading?.windows ?? []).filter { w in w.resetsAt.map { $0 * 1000 > now } ?? true }
}

/// The providers usage speaks of, in order.
public let usageProviders: [(id: String, name: String)] = [("claude", "Claude"), ("codex", "Codex"), ("antigravity", "Antigravity")]

/// A provider's name: those the app knows by theirs, any other its id with a capital.
public func providerName(_ id: String) -> String {
    usageProviders.first { $0.id == id }?.name ?? (id.prefix(1).uppercased() + id.dropFirst())
}

/// One provider's reading, Claude's from the plan.
public func readingOf(_ id: String, plan: PlanUsage?, providers: [String: ProviderUsage]) -> ProviderUsage? {
    id == "claude" ? claudeUsage(plan) : providers[id]
}

/// The limits a chat runs against: its provider's (named as the chat names it, "Codex"), or for Claude the account it is on.
public func chatUsage(provider: String?, account: String?, plan: PlanUsage?, providers: [String: ProviderUsage]) -> ProviderUsage? {
    guard let provider, provider != "Claude" else {
        if let account, !account.isEmpty { return plan?.accounts.first { $0.id == account }.map(accountUsage) }
        return claudeUsage(plan)
    }
    guard let id = usageProviders.first(where: { $0.name == provider })?.id, id != "claude" else { return nil }
    return providers[id]
}

/// Which of one provider's limits is nearest its end: the worst off, then the fullest.
public func tightestOf(_ windows: [UsageWindow], now: Int) -> UsageWindow? {
    var best: (w: UsageWindow, tone: UsageTone)?
    for w in windows {
        let tone = windowOf(w, now: now).tone
        if best == nil || tone > best!.tone || (tone == best!.tone && w.used > best!.w.used) { best = (w, tone) }
    }
    return best?.w
}

public struct Tightest: Equatable, Sendable {
    public var provider: String
    public var window: UsageWindow
    public var view: WindowView
}

/// The one limit nearest its end across the providers: the worst off first, then the fullest. Nil when none has said.
public func tightest(plan: PlanUsage?, providers: [String: ProviderUsage], now: Int) -> Tightest? {
    var best: Tightest?
    // Every provider, and each of Claude's other accounts beside its default login.
    let readings = usageProviders.map { ($0.name, readingOf($0.id, plan: plan, providers: providers)) }
        + (plan?.accounts ?? []).map { ("Claude", Optional(accountUsage($0))) }
    for (name, reading) in readings {
        guard let w = tightestOf(currentUsageWindows(reading, now: now), now: now) else { continue }
        let view = windowOf(w, now: now)
        if best == nil || view.tone > best!.view.tone || (view.tone == best!.view.tone && w.used > best!.window.used) {
            best = Tightest(provider: name, window: w, view: view)
        }
    }
    return best
}

/// The tightest limit in words: "Claude weekly limit 81% used, out Thu 18:20".
public func tightestText(_ t: Tightest) -> String {
    let title = t.view.title
    let said = t.view.tone == .stop
        ? "\(title)\(title.lowercased().hasSuffix("limit") ? "" : " limit") reached"
        : "\(title) \(t.view.percent)% used"
    let short = t.view.short.isEmpty ? "" : ", \(t.view.short.prefix(1).lowercased())\(t.view.short.dropFirst())"
    return "\(t.provider) \(said.prefix(1).lowercased())\(said.dropFirst())\(short)"
}

/// A limit's short line as the Usage board says it: "runs out Thu at this pace", "on pace", or the rest in lower case.
public func paceWords(_ short: String) -> String {
    if short.hasPrefix("Out ") {
        let rest = String(short.dropFirst(4))
        let first = rest.split(separator: " ").first.map(String.init) ?? rest
        let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "today", "tomorrow"]
        return "runs out \(days.contains { $0.caseInsensitiveCompare(first) == .orderedSame } ? first : rest) at this pace"
    }
    if short.hasPrefix("On pace for ") { return "on pace" }
    return short.isEmpty ? "" : short.prefix(1).lowercased() + short.dropFirst()
}
