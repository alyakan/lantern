import LanternLink
import LanternProtocol
import LanternStore
import LanternView
import Observation
import UIKit
import UserNotifications

/// Notifications on this phone. The Mac pushes straight to Apple with this phone's device token when a chat needs you or
/// finishes (and for web Claude's work and to-do reminders): the push carries a chat id and a kind, and its words are sealed
/// with a key only this phone has (the notification extension opens them). This registers for them, tells each new connection
/// the token and the key, opens the chat a tap is about, and does what a button asks (see ButtonRunner).
@MainActor
@Observable
final class PushCenter: NSObject {
    static let shared = PushCenter()

    /// Where push stands, for Settings.
    private(set) var status: PushStatus?
    /// The chat a tapped notification asked to open, for the chats list to open and clear.
    var opening: String?

    @ObservationIgnored private weak var model: AppModel?
    @ObservationIgnored private var token: String?
    @ObservationIgnored private let runner = ButtonRunner()

    /// Starts listening (every launch: iOS doesn't keep the buttons). Permission is asked once a Mac is connected, not before
    /// the phone is even paired.
    func start(_ model: AppModel) {
        self.model = model
        let center = UNUserNotificationCenter.current()
        center.setNotificationCategories(Set(notificationCategories.map(Self.category)))
        model.onSessionReady = { [weak self] in
            self?.connected()
            LiveCenter.shared.connected()
            if let model = self?.model { ShipActivityCenter.shared.connected(model) }
        }
    }

    private func connected() {
        if token == nil { Task { await register() } }
        tellMac()
    }

    private func register() async {
        let center = UNUserNotificationCenter.current()
        var settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
            settings = await center.notificationSettings()
        }
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional || settings.authorizationStatus == .ephemeral else {
            status = .denied
            return
        }
        UIApplication.shared.registerForRemoteNotifications()
    }

    /// The app came back from Settings, maybe with notifications turned on there.
    func recheck() {
        guard status == .denied else { return }
        Task { await register() }
    }

    func gotToken(_ data: Data) {
        token = deviceTokenHex(data)
        tellMac()
    }

    func failedToRegister(_ error: any Error) {
        status = .failed(error.localizedDescription)
    }

    /// Each connection hears the token and the key again: the Mac keeps the last it was given.
    private func tellMac() {
        guard let sync = model?.sync, !sync.features.isEmpty else { return }
        if let token {
            Task {
                do {
                    try await sync.registerPushToken(token)
                    status = .registered
                } catch {
                    status = .failed(error.localizedDescription)
                }
            }
        }
        Task {
            _ = await PushKey.share(features: sync.features, store: PushKeychain(), random: Self.random) { try await sync.registerPushKey($0) }
        }
    }

    private static func random(_ n: Int) -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: n)
        guard SecRandomCopyBytes(kSecRandomDefault, n, &bytes) == errSecSuccess else { return (0 ..< n).map { _ in UInt8.random(in: .min ... .max) } }
        return bytes
    }

    private static func category(_ c: NotificationCategory) -> UNNotificationCategory {
        let actions: [UNNotificationAction] = c.buttons.map { b in
            var options: UNNotificationActionOptions = []
            if b.authenticationRequired { options.insert(.authenticationRequired) }
            if b.destructive { options.insert(.destructive) }
            if let input = b.textInput {
                return UNTextInputNotificationAction(identifier: b.id, title: b.title, options: options, textInputButtonTitle: input.send, textInputPlaceholder: input.placeholder)
            }
            return UNNotificationAction(identifier: b.id, title: b.title, options: options)
        }
        return UNNotificationCategory(identifier: c.id, actions: actions, intentIdentifiers: [])
    }
}

/// The delegate methods below take completion handlers, not the `async` forms. An `async` method's result is handed to the
/// system's handler where the body ends, on a background thread, and UIKit asserts the main thread there (a crash on a tap,
/// read from a crash report). Keep the plain `@escaping` signatures too: with `@Sendable` or `@MainActor` on the handler the
/// method silently stops being the delegate's method.
extension PushCenter: UNUserNotificationCenterDelegate {
    /// While the app is open a chat that needs you already shows on screen: a banner on top would only repeat. A to-do's reminder
    /// shows nowhere else, so it still comes as a banner.
    nonisolated func userNotificationCenter(_: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let data = pushData(notification.request.content.userInfo)
        let options: UNNotificationPresentationOptions = todoOfNotification(data) != nil ? [.banner, .list, .sound] : []
        nonisolated(unsafe) let done = completionHandler
        Task { @MainActor in
            done(options)
        }
    }

    nonisolated func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let press = NotificationPress(
            notification: response.notification.request.identifier,
            action: response.actionIdentifier,
            text: (response as? UNTextInputNotificationResponse)?.userText,
            data: pushData(response.notification.request.content.userInfo)
        )
        nonisolated(unsafe) let done = completionHandler
        Task { @MainActor in
            // The button's work finishes before the handler runs: iOS may suspend the app once it is called.
            await handle(press)
            done()
        }
    }

    private func handle(_ press: NotificationPress) async {
        if press.action == NotifyID.tap {
            if let slot = slotOfNotification(press.data) { opening = slot }
            return
        }
        _ = await runner.run(press, host: self)
    }
}

extension PushCenter: ActionHost {
    /// The native app has no lock of its own yet (Face ID guards the terminal only), so nothing here is locked.
    func lockOn() async throws -> Bool { false }

    func connected(withinMs ms: Int) async -> Bool { await connectedWithin(self, ms: ms) }

    func answer(slot: String, requestId: String, allow: Bool) async throws {
        guard let model else { throw CocoaError(.userCancelled) }
        try await model.sync.answer(slot, requestId: requestId, allow: allow)
    }

    func send(slot: String, text: String) async throws -> Bool {
        guard let model else { throw CocoaError(.userCancelled) }
        return try await model.sync.sendReply(slot, text)
    }

    func hold(slot: String, text: String) async -> Bool {
        guard let model, model.sync.hold(slot, text) else { return false }
        return await model.sync.outboxKept()
    }

    func todoEdit(project: String, edit: RemoteTodoEdit) async throws {
        guard let model else { throw CocoaError(.userCancelled) }
        _ = try await model.sync.todoEdit(project, edit)
    }

    func tell(title: String, body: String) async {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }
}

extension PushCenter: ConnectionProbe {
    func now() -> Int { Int(Date().timeIntervalSince1970 * 1000) }

    func up() -> Bool {
        if case .connected = model?.state { return true }
        return false
    }

    func alive() async -> Bool { await model?.sync.alive() ?? false }

    func redial() { model?.connection.resume() }

    func changed(withinMs ms: Int) async {
        try? await Task.sleep(for: .milliseconds(max(ms, 50)))
    }
}

/// Hands iOS's push registration to the push center.
final class AppDelegate: NSObject, UIApplicationDelegate {
    /// The delegate is set before launch finishes, or a tap that started the app is never heard.
    func application(_: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = PushCenter.shared
        return true
    }

    func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushCenter.shared.gotToken(deviceToken)
    }

    func application(_: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        PushCenter.shared.failedToRegister(error)
    }
}
