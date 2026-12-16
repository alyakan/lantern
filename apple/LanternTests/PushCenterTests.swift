import Testing
import UserNotifications
@testable import Lantern

/// A UNNotificationResponse can't be made in a test, so a tap itself needs a real phone. This checks that the two delegate
/// methods still have the signatures the system looks for. It can't tell them from the `async` forms, which answer to the same
/// selectors but call the handler off the main thread (see PushCenter).
@Suite("The push center's delegate methods")
struct PushCenterTests {
    @Test func respondsToTheDelegateSelectors() {
        let center = PushCenter.shared
        #expect(center.responds(to: #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:didReceive:withCompletionHandler:))))
        #expect(center.responds(to: #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:willPresent:withCompletionHandler:))))
    }
}
