import Foundation
import LanternProtocol
import LanternView
import Testing

@MainActor
private final class Host: ActionHost {
    var calls: [String] = []
    var told: [[String]] = []
    var lock: () throws -> Bool = { false }
    var reach = true
    var refuse: String?
    /// The link goes with a reply: it waits on the phone.
    var lost = false

    func lockOn() async throws -> Bool { try lock() }
    func connected(withinMs _: Int) async -> Bool { reach }
    func answer(slot: String, requestId: String, allow: Bool) async throws {
        if let refuse { throw Refused(message: refuse) }
        calls.append("answer \(slot) \(requestId) \(allow)")
    }

    func send(slot: String, text: String) async throws -> Bool {
        if let refuse { throw Refused(message: refuse) }
        calls.append("send \(slot) \(text)")
        return !lost
    }

    func hold(slot: String, text: String) async -> Bool {
        calls.append("hold \(slot) \(text)")
        return true
    }
    func todoEdit(project: String, edit: RemoteTodoEdit) async throws {
        switch edit {
        case let .snooze(s): calls.append("todo \(project) snooze \(s.id) \(s.until)")
        case let .done(d): calls.append("todo \(project) done \(d.id) \(d.done)")
        default: calls.append("todo \(project) other")
        }
    }

    func tell(title: String, body: String) async { told.append([title, body]) }
}

private struct Refused: Error, LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

private func response(_ action: String, _ data: [String: String] = ["slot": "release", "kind": "needs_you", "request_id": "p1"], id: String = "n1", text: String? = nil) -> NotificationPress {
    NotificationPress(notification: id, action: action, text: text, data: data)
}

private func button(_ id: String) -> NotificationButton {
    notificationCategories.flatMap(\.buttons).first { $0.id == id }!
}

@Suite struct NotificationButtonsTests {
    @Test func asksForUnlockBeforeAllowAndReplyButNotDenyAndNeverOpensTheApp() {
        #expect(button(NotifyID.allow).authenticationRequired)
        #expect(button(NotifyID.reply).authenticationRequired)
        #expect(!button(NotifyID.deny).authenticationRequired && button(NotifyID.deny).destructive)
        #expect(button(NotifyID.reply).textInput != nil)
        #expect(button(NotifyID.todoDone).authenticationRequired)
        #expect(!button(NotifyID.todoSnooze).authenticationRequired)
    }

    @Test func areFiledUnderTheNamesTheMacsPushUses() {
        #expect(notificationCategories.map(\.id) == ["lantern_decide", "lantern_reply", "lantern_todo"])
    }

    @Test func takesOnlyAnIdAndAChatThatLookLikeOnesTheMacGives() {
        #expect(requestIdOfNotification(["request_id": "toolu_01A-b.c:d"]) == "toolu_01A-b.c:d")
        for bad in ["", "a b", "../x", String(repeating: "x", count: 101)] { #expect(requestIdOfNotification(["request_id": bad]) == nil) }
        #expect(requestIdOfNotification(nil) == nil)
        #expect(slotOfNotification(["slot": "release"]) == "release")
        for bad in ["", "../etc", String(repeating: "a", count: 17)] { #expect(slotOfNotification(["slot": bad]) == nil) }
    }

    @Test func readsTheDataAPushCarriesAndOnlyItsStrings() {
        let info: [AnyHashable: Any] = ["aps": ["alert": "x"], "body": ["slot": "a", "kind": "needs_you", "request_id": "p1", "n": 3]]
        #expect(pushData(info) == ["slot": "a", "kind": "needs_you", "request_id": "p1"])
        #expect(pushData(["aps": [:]]) == nil)
    }

    @Test func aReminderNamesItsProjectByAToken() {
        let token = "0123456789abcdef"
        #expect(todoOfNotification(["kind": "todo", "project": token, "todo": "ab12"]) == TodoAbout(project: token, todo: "ab12"))
        #expect(todoOfNotification(["kind": "todo", "project": token]) == TodoAbout(project: token, todo: nil))
        #expect(todoOfNotification(["kind": "todo", "project": "/Users/me/app", "todo": "ab"]) == nil)
        #expect(todoOfNotification(["kind": "needs_you", "project": token, "todo": "ab"]) == nil)
    }
}

@MainActor
@Suite struct NotificationPressTests {
    @Test func allowsOrDeniesTheVeryPromptTheNotificationNamed() async {
        let a = Host(), d = Host()
        #expect(await ButtonRunner().run(response(NotifyID.allow), host: a) == .answered(allow: true))
        #expect(await ButtonRunner().run(response(NotifyID.deny), host: d) == .answered(allow: false))
        #expect(a.calls == ["answer release p1 true"])
        #expect(d.calls == ["answer release p1 false"])
    }

    @Test func sendsWhatWasTypedIntoTheChatTheNotificationNamed() async {
        let h = Host()
        #expect(await ButtonRunner().run(response(NotifyID.reply, ["slot": "release", "kind": "finished"], text: "  now run the tests  "), host: h) == .sent)
        #expect(h.calls == ["send release now run the tests"])
    }

    @Test func doesNothingForATapAnEmptyReplyOrAnUnknownButton() async {
        let h = Host()
        for r in [response(NotifyID.tap), response(NotifyID.reply, ["slot": "a"], text: "   "), response("something-else")] {
            #expect(await ButtonRunner().run(r, host: h) == .ignored)
        }
        #expect(h.calls.isEmpty && h.told.isEmpty)
    }

    @Test func doesTheSamePressOnceEvenWhenItArrivesAgain() async {
        let h = Host(), runner = ButtonRunner()
        _ = await runner.run(response(NotifyID.allow), host: h)
        #expect(await runner.run(response(NotifyID.allow), host: h) == .ignored)
        _ = await runner.run(response(NotifyID.deny, ["slot": "release", "request_id": "p2"], id: "n2"), host: h)
        #expect(h.calls.count == 2)
    }

    @Test func answersAPromptItCantPlaceOrAMacItCantReachInANotification() async {
        let lost = Host()
        #expect(await ButtonRunner().run(response(NotifyID.allow, ["slot": "release"]), host: lost) == .failed("That notification doesn't say which chat or prompt it was for. Open Lantern."))
        #expect(lost.calls.isEmpty && lost.told.first?.first == "Couldn't allow that")
        let away = Host()
        away.reach = false
        _ = await ButtonRunner().run(response(NotifyID.deny), host: away)
        #expect(away.calls.isEmpty)
        #expect(away.told == [["Couldn't deny that", "Lantern couldn't reach your Mac. Open Lantern to do it."]])
    }

    /// What was typed into a notification isn't lost for want of the Mac: it waits in its chat on the phone and goes once the Mac is
    /// back, and the user is told so.
    @Test func keepsAReplyItCantSendNowToGoOnceTheMacIsBack() async {
        let mute = Host()
        mute.reach = false
        #expect(await ButtonRunner().run(response(NotifyID.reply, ["slot": "a"], text: "hi"), host: mute) == .waits)
        #expect(mute.calls == ["hold a hi"])
        #expect(mute.told.first?.first == "Your reply will go when Lantern reaches your Mac")
        let dropped = Host()
        dropped.lost = true
        #expect(await ButtonRunner().run(response(NotifyID.reply, ["slot": "a"], text: "ship it"), host: dropped) == .waits)
        #expect(dropped.told.first?.first == "Your reply will go when Lantern reaches your Mac")
        let refused = Host()
        refused.refuse = "That chat isn't open on your Mac."
        #expect(await ButtonRunner().run(response(NotifyID.reply, ["slot": "a"], text: "hi"), host: refused) == .failed("That chat isn't open on your Mac."))
        #expect(refused.told.first?.first == "Couldn't send your reply")
    }

    @Test func wontAllowOrReplyWhileLanternsLockIsOnButStillDenies() async {
        let h = Host()
        h.lock = { true }
        #expect(await ButtonRunner().run(response(NotifyID.allow), host: h) == .failed("Lantern is locked. Open Lantern to do it."))
        #expect(await ButtonRunner().run(response(NotifyID.reply, ["slot": "a"], id: "n9", text: "hi"), host: h) == .failed("Lantern is locked. Open Lantern to do it."))
        #expect(h.calls.isEmpty)
        #expect(await ButtonRunner().run(response(NotifyID.deny), host: h) == .answered(allow: false))
        let unknown = Host()
        unknown.lock = { throw Refused(message: "no") }
        if case .failed = await ButtonRunner().run(response(NotifyID.allow), host: unknown) {} else { Issue.record("a lock that can't be read counts as on") }
    }

    @Test func saysWhyTheMacRefused() async {
        let h = Host()
        h.refuse = "That was answered already, or Claude stopped asking."
        #expect(await ButtonRunner().run(response(NotifyID.allow), host: h) == .failed("That was answered already, or Claude stopped asking."))
        #expect(h.told == [["Couldn't allow that", "That was answered already, or Claude stopped asking."]])
    }

    @Test func aRemindersButtonsPutItOffOrTickItOffOnTheProjectThePushNamed() async {
        let token = "0123456789abcdef"
        let data = ["slot": "", "kind": "todo", "project": token, "todo": "ab12"]
        var local = Calendar(identifier: .gregorian)
        local.timeZone = TimeZone(identifier: "Europe/Berlin")!
        let now = 1_800_000_000_000
        let h = Host()
        let runner = ButtonRunner(now: { now }, calendar: local)
        #expect(await runner.run(response(NotifyID.todoSnooze, data, id: "r1"), host: h) == .todo("snooze"))
        #expect(await runner.run(response(NotifyID.todoDone, data, id: "r2"), host: h) == .todo("done"))
        _ = await runner.run(response(NotifyID.todoTomorrow, data, id: "r3"), host: h)
        #expect(h.calls[0] == "todo \(token) snooze ab12 \(now + 3_600_000)")
        #expect(h.calls[1] == "todo \(token) done ab12 true")
        let until = Int(h.calls[2].split(separator: " ").last!)!
        #expect(local.component(.hour, from: Date(timeIntervalSince1970: Double(until) / 1000)) == 9)
        #expect(until > now)
    }

    @Test func doneRespectsLanternsLockAndAReminderWithoutAnItemDoesNothing() async {
        let token = "0123456789abcdef"
        let h = Host()
        h.lock = { true }
        if case .failed = await ButtonRunner().run(response(NotifyID.todoDone, ["kind": "todo", "project": token, "todo": "ab"]), host: h) {} else { Issue.record("locked") }
        #expect(h.told.first?[1].contains("locked") == true)
        #expect(await ButtonRunner().run(response(NotifyID.todoSnooze, ["kind": "todo", "project": token, "todo": "ab"], id: "n2"), host: h) == .todo("snooze"))
        let none = Host()
        if case .failed = await ButtonRunner().run(response(NotifyID.todoDone, ["kind": "todo", "project": token]), host: none) {} else { Issue.record("no item") }
        #expect(none.calls.isEmpty)
    }
}

@MainActor
private final class FakeLink: ConnectionProbe {
    var t = 0
    var log: [String] = []
    var isUp: () -> Bool = { true }
    var answers: () async -> Bool = { true }
    var onWait: (Int) -> Void = { _ in }

    func now() -> Int { t }
    func up() -> Bool { isUp() }
    func alive() async -> Bool { await answers() }
    func redial() { log.append("redial") }
    func changed(withinMs ms: Int) async {
        t += ms
        onWait(ms)
    }
}

@MainActor
@Suite struct ConnectedWithinTests {
    @Test func trustsAConnectionOnceTheMacHasAnsweredOverIt() async {
        let l = FakeLink()
        #expect(await connectedWithin(l, ms: 20000))
        #expect(l.log == ["redial"])
    }

    @Test func dialsAgainUntilALinkThatSaysItIsUpAnswers() async {
        let l = FakeLink()
        var tries = 0
        l.answers = {
            tries += 1
            return tries >= 3
        }
        #expect(await connectedWithin(l, ms: 20000))
        #expect(tries == 3)
        #expect(l.log.count >= 3)
    }

    @Test func waitsForItToComeUpAndGivesUpWhenTheTimeIsGone() async {
        let l = FakeLink()
        var up = false, waits = 0
        l.isUp = { up }
        l.onWait = { _ in
            waits += 1
            if waits == 2 { up = true }
        }
        #expect(await connectedWithin(l, ms: 20000))
        #expect(waits == 2)
        let never = FakeLink()
        never.isUp = { false }
        #expect(await connectedWithin(never, ms: 5000) == false)
    }
}

@Suite struct PushLineTests {
    @Test func saysWherePushStands() {
        #expect(pushLine(.registered) == "Notifications are on.")
        #expect(pushLine(.denied) == "Notifications are off. Turn them on in Settings to hear when a chat needs you.")
        #expect(pushLine(.notADevice) == "Notifications need a real phone or iPad.")
        #expect(pushLine(.failed("no network")) == "Notifications couldn't be set up: no network")
        #expect(pushLine(nil) == "")
    }

    @Test func aDeviceTokenIsItsBytesInHex() {
        #expect(deviceTokenHex(Data([0x0a, 0xff, 0x00, 0x12])) == "0aff0012")
    }
}
