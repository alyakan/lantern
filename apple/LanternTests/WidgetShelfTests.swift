import Testing
import UIKit
@testable import Lantern

/// What a chat keeps of its widgets that aren't live. A picture of one is megabytes; its height is nothing.
@MainActor
@Suite("A widget's picture")
struct WidgetShelfTests {
    private let picture = UIGraphicsImageRenderer(size: CGSize(width: 10, height: 10)).image { _ in }

    /// `count` widgets come on screen and leave it, one after another, each with a picture and a height.
    private func shelf(_ count: Int) -> (WidgetShelf, [WidgetSession]) {
        let shelf = WidgetShelf()
        let sessions = (0 ..< count).map { n -> WidgetSession in
            let session = shelf.session("w\(n)")
            shelf.appeared("w\(n)")
            session.standIn(picture, height: 200)
            shelf.left("w\(n)")
            return session
        }
        return (shelf, sessions)
    }

    /// Fourteen: the last two are still live (there is room, though they have left), eight more keep a picture.
    @Test func onlyTheLatestFewThatAreNotLiveKeepTheirPictures() {
        let (_, sessions) = shelf(14)
        #expect(sessions.map { $0.picture != nil } == Array(repeating: false, count: 4) + Array(repeating: true, count: 10))
        #expect(sessions.allSatisfy { $0.height == 200 }, "what stands for a widget keeps its height, so nothing jumps")
    }

    @Test func aMemoryWarningLetsEveryPictureGo() async throws {
        let (shelf, sessions) = shelf(4)
        NotificationCenter.default.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        try await Task.sleep(for: .milliseconds(100))
        #expect(sessions.allSatisfy { $0.picture == nil })
        #expect(sessions.allSatisfy { $0.height == 200 })
        withExtendedLifetime(shelf) {}
    }
}
