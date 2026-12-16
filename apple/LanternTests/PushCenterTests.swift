import Testing
import UserNotifications
@testable import Lantern

/// The tap itself needs a real phone, so a UNNotificationResponse can't be made here. These check the two delegate methods
/// still have the signatures UIKit looks for: a wrong one (an `async` form, or `@Sendable` on the handler) silently stops
/// matching, and the tap crashes instead of opening the chat.
@Suite("The push center's delegate methods")
struct PushCenterTests {
    @Test func respondsToTheDelegateSelectors() {
        let center = PushCenter.shared
        #expect(center.responds(to: #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:didReceive:withCompletionHandler:))))
        #expect(center.responds(to: #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:willPresent:withCompletionHandler:))))
    }
}