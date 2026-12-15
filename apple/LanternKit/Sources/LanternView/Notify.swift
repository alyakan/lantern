import Foundation
import LanternProtocol

/// The names notifications and their buttons go by. The Mac picks the buttons by the category it names in the push (CATEGORY_* in
/// src-tauri/src/remote/notifier.rs, which must agree with these), and puts the chat and, for a prompt, its request id in the data.
public enum NotifyID {
    public static let decideCategory = "lantern_decide"
    public static let replyCategory = "lantern_reply"
    public static let todoCategory = "lantern_todo"
    public static let allow = "allow"
    public static let deny = "deny"
    public static let reply = "reply"
    public static let todoSnooze = "todo_snooze"
    public static let todoTomorrow = "todo_tomorrow"
    public static let todoDone = "todo_done"
    /// What iOS calls a plain tap on a notification (UNNotificationDefaultActionIdentifier).
    public static let tap = "com.apple.UNNotificationDefaultActionIdentifier"
}

public struct NotificationButton: Equatable, Sendable {
    public var id: String
    public var title: String
    /// Reply's text field: its Send button and placeholder.
    public var textInput: (send: String, placeholder: String)?
    public var destructive = false
    /// The phone (or watch) must be unlocked first: the button lets Claude do something.
    public var authenticationRequired: Bool

    public static func == (a: Self, b: Self) -> Bool {
        a.id == b.id && a.title == b.title && a.textInput?.send == b.textInput?.send && a.textInput?.placeholder == b.textInput?.placeholder
            && a.destructive == b.destructive && a.authenticationRequired == b.authenticationRequired
    }
}

public struct NotificationCategory: Sendable {
    public var id: String
    public var buttons: [NotificationButton]
}

/// The categories to register with iOS. None of the buttons opens the app: on the watch that is the point, and the phone then
/// answers in the background. Allow, Reply and Done need the phone unlocked; Deny and putting a reminder off don't.
public let notificationCategories: [NotificationCategory] = [
    NotificationCategory(id: NotifyID.decideCategory, buttons: [
        NotificationButton(id: NotifyID.allow, title: "Allow", authenticationRequired: true),
        NotificationButton(id: NotifyID.deny, title: "Deny", destructive: true, authenticationRequired: false),
    ]),
    NotificationCategory(id: NotifyID.replyCategory, buttons: [
        NotificationButton(id: NotifyID.reply, title: "Reply", textInput: ("Send", "Message"), authenticationRequired: true),
    ]),
    NotificationCategory(id: NotifyID.todoCategory, buttons: [
        NotificationButton(id: NotifyID.todoSnooze, title: "In 1 hour", authenticationRequired: false),
        NotificationButton(id: NotifyID.todoTomorrow, title: "Tomorrow", authenticationRequired: false),
        NotificationButton(id: NotifyID.todoDone, title: "Done", authenticationRequired: true),
    ]),
]

/// The data a push from the Mac carries (under "body" beside "aps"), its strings only; nil when it has none.
public func pushData(_ userInfo: [AnyHashable: Any]) -> [String: String]? {
    guard let body = userInfo["body"] as? [String: Any] else { return nil }
    return body.compactMapValues { $0 as? String }
}

private func matches(_ s: String, _ pattern: String) -> Bool {
    s.range(of: pattern, options: .regularExpression) != nil
}

/// The chat a notification is about; nil for anything that doesn't look like a slot the Mac gives.
public func slotOfNotification(_ data: [String: String]?) -> String? {
    guard let slot = data?["slot"], matches(slot, "^[A-Za-z0-9-]{1,16}$") else { return nil }
    return slot
}

/// The prompt a notification is about: the Mac puts its id in the data, and nothing else is let through.
public func requestIdOfNotification(_ data: [String: String]?) -> String? {
    guard let id = data?["request_id"], matches(id, "^[A-Za-z0-9_.:-]{1,100}$") else { return nil }
    return id
}

public struct TodoAbout: Equatable, Sendable {
    /// The project as a token the Mac maps back (no path goes through Apple).
    public var project: String
    /// The item, when the reminder is about one.
    public var todo: String?

    public init(project: String, todo: String?) {
        self.project = project
        self.todo = todo
    }
}

/// What a reminder's push is about; nil for any other push, or one that names its project by anything but a token.
public func todoOfNotification(_ data: [String: String]?) -> TodoAbout? {
    guard let data, data["kind"] == "todo", let project = data["project"], matches(project, "^[0-9a-f]{16}$") else { return nil }
    let todo = data["todo"].flatMap { matches($0, "^[0-9a-f]{1,32}$") ? $0 : nil }
    return TodoAbout(project: project, todo: todo)
}

/// 9:00 tomorrow on this phone's clock, in ms.
public func tomorrowMorning(_ now: Int, calendar: Calendar = .current) -> Int {
    let today = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000))
    let at = calendar.date(byAdding: DateComponents(day: 1, hour: 9), to: today) ?? today
    return Int(at.timeIntervalSince1970 * 1000)
}

/// One press on a notification: a tap or one of its buttons.
public struct NotificationPress: Sendable {
    public var notification: String
    public var action: String
    public var text: String?
    public var data: [String: String]?

    public init(notification: String, action: String, text: String?, data: [String: String]?) {
        self.notification = notification
        self.action = action
        self.text = text
        self.data = data
    }
}

/// What a button's work needs: the connection to the Mac, and a way to say it didn't work.
@MainActor
public protocol ActionHost: AnyObject {
    /// Whether Lantern's own lock is on (the user's choice in Settings).
    func lockOn() async throws -> Bool
    /// True once there is a working connection to the Mac, or false after waiting `withinMs` for one.
    func connected(withinMs: Int) async -> Bool
    func answer(slot: String, requestId: String, allow: Bool) async throws
    /// Sends a reply: true once it went, false when it waits on this phone for the Mac (the link went with it).
    func send(slot: String, text: String) async throws -> Bool
    /// Keeps a reply on this phone, shown in its chat, to go once the Mac can be reached: whether it could.
    func hold(slot: String, text: String) async -> Bool
    func todoEdit(project: String, edit: RemoteTodoEdit) async throws
    /// A notification of the phone's own, for what didn't work (the success is the notification going away).
    func tell(title: String, body: String) async
}

public enum ActionResult: Equatable, Sendable {
    case ignored
    case answered(allow: Bool)
    case sent
    /// A reply the Mac couldn't be reached for: it waits on this phone and goes once the Mac is back.
    case waits
    case todo(String)
    case failed(String)
}

/// How long a button waits for the Mac: the app may have just been woken and must find it first.
public let connectWaitMs = 20000
/// The longest message a Reply sends.
private let replyMax = 10000

/// Does what a notification's buttons ask, each press once (the same response can arrive again), and says in a notification
/// when one can't be done instead of failing silently. Allow and Reply are refused while Lantern's own lock is on (a button would
/// get round it); Deny is always safe.
@MainActor
public final class ButtonRunner {
    private var handled: Set<String> = []
    private let now: () -> Int
    private let calendar: Calendar

    public init(now: @escaping () -> Int = { Int(Date().timeIntervalSince1970 * 1000) }, calendar: Calendar = .current) {
        self.now = now
        self.calendar = calendar
    }

    public static func isButton(_ action: String) -> Bool {
        [NotifyID.allow, NotifyID.deny, NotifyID.reply, NotifyID.todoSnooze, NotifyID.todoTomorrow, NotifyID.todoDone].contains(action)
    }

    public func run(_ r: NotificationPress, host: any ActionHost) async -> ActionResult {
        guard Self.isButton(r.action) else { return .ignored }
        let once = "\(r.notification):\(r.action)"
        guard !handled.contains(once) else { return .ignored }
        handled.insert(once)
        if [NotifyID.todoSnooze, NotifyID.todoTomorrow, NotifyID.todoDone].contains(r.action) { return await todo(r, host: host) }
        let slot = slotOfNotification(r.data)
        let requestId = requestIdOfNotification(r.data)
        let reply = r.action == NotifyID.reply
        let allow = r.action == NotifyID.allow
        let text = String((r.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(replyMax))
        let what = reply ? "send your reply" : allow ? "allow that" : "deny that"
        func fail(_ why: String) async -> ActionResult {
            await host.tell(title: "Couldn't \(what)", body: why)
            return .failed(why)
        }
        guard let slot, reply || requestId != nil else { return await fail("That notification doesn't say which chat or prompt it was for. Open Lantern.") }
        if reply, text.isEmpty { return .ignored }
        if reply || allow, (try? await host.lockOn()) ?? true { return await fail("Lantern is locked. Open Lantern to do it.") }
        // A reply is what the user wrote: it isn't lost for want of the Mac, it waits for it.
        func waits() async -> ActionResult {
            await host.tell(title: "Your reply will go when Lantern reaches your Mac", body: "Lantern couldn't reach your Mac, so your reply waits in its chat on this phone.")
            return .waits
        }
        guard await host.connected(withinMs: connectWaitMs) else {
            if reply {
                guard await host.hold(slot: slot, text: text) else {
                    return await fail("Lantern couldn't reach your Mac, or keep your reply on this phone. Open Lantern to send it.")
                }
                return await waits()
            }
            return await fail("Lantern couldn't reach your Mac. Open Lantern to do it.")
        }
        do {
            if reply {
                return try await host.send(slot: slot, text: text) ? .sent : await waits()
            }
            try await host.answer(slot: slot, requestId: requestId!, allow: allow)
            return .answered(allow: allow)
        } catch {
            return await fail(Self.words(error))
        }
    }

    private func todo(_ r: NotificationPress, host: any ActionHost) async -> ActionResult {
        let done = r.action == NotifyID.todoDone
        let what = done ? "tick that off" : "put that off"
        func fail(_ why: String) async -> ActionResult {
            await host.tell(title: "Couldn't \(what)", body: why)
            return .failed(why)
        }
        guard let about = todoOfNotification(r.data), let item = about.todo else { return await fail("That reminder doesn't say which to-do it was for. Open Lantern.") }
        if done, (try? await host.lockOn()) ?? true { return await fail("Lantern is locked. Open Lantern to do it.") }
        guard await host.connected(withinMs: connectWaitMs) else { return await fail("Lantern couldn't reach your Mac. Open Lantern to do it.") }
        let at = now()
        let edit: RemoteTodoEdit = done ? .done(.init(done: true, id: item))
            : .snooze(.init(id: item, until: r.action == NotifyID.todoTomorrow ? tomorrowMorning(at, calendar: calendar) : at + 3_600_000))
        do {
            try await host.todoEdit(project: about.project, edit: edit)
            return .todo(done ? "done" : "snooze")
        } catch {
            return await fail(Self.words(error))
        }
    }

    private static func words(_ error: any Error) -> String {
        let said = error.localizedDescription
        return said.isEmpty ? "Your Mac said no." : said
    }
}

/// What waiting for a connection needs: the clock (ms), whether the app thinks it is connected, a round trip to the Mac, a nudge
/// to dial again, and a wait that ends early when the connection changes.
@MainActor
public protocol ConnectionProbe: AnyObject {
    func now() -> Int
    func up() -> Bool
    func alive() async -> Bool
    func redial()
    func changed(withinMs: Int) async
}

/// Waits up to `ms` for a connection that works. An app woken for a button may still say it is connected from before it was
/// suspended, over a link the phone has dropped since: so a connection is trusted only once the Mac has answered over it, and a
/// link that doesn't answer is dialled again.
@MainActor
public func connectedWithin(_ link: any ConnectionProbe, ms: Int) async -> Bool {
    let until = link.now() + ms
    link.redial()
    while link.now() < until {
        if link.up(), await link.alive() { return true }
        link.redial()
        await link.changed(withinMs: min(1000, max(until - link.now(), 0)))
    }
    return false
}

/// Where notifications stand on this device.
public enum PushStatus: Equatable, Sendable {
    case registered
    case denied
    case notADevice
    case failed(String)
}

/// The words for where push stands, for Settings.
public func pushLine(_ status: PushStatus?) -> String {
    switch status {
    case .registered: "Notifications are on."
    case .denied: "Notifications are off. Turn them on in Settings to hear when a chat needs you."
    case .notADevice: "Notifications need a real phone or iPad."
    case let .failed(why): "Notifications couldn't be set up: \(why)"
    case nil: ""
    }
}

/// An APNs device token as the Mac pushes to Apple with it: its bytes in lower-case hex.
public func deviceTokenHex(_ token: Data) -> String {
    token.map { String(format: "%02x", $0) }.joined()
}
