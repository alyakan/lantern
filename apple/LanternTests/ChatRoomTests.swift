import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// A docked card's height is worked out from the room measured here, so what is measured must not depend on the card. When it
/// did, a chat under another screen (offered no height) sized its card from itself for ever and kept a processor core busy.
@MainActor
@Suite("The room a chat has")
struct ChatRoomTests {
    /// What a chat offered `offered` points reports while a card `card` points tall sits over its box.
    private func rooms(offered: CGFloat, card: CGFloat) async throws -> [CGFloat] {
        var seen: [CGFloat] = []
        let chat = ScrollView { Color.clear.frame(height: 40) }
            .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: card) }
            .measuringRoom { seen.append($0) }
            .frame(height: offered)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: chat)
        window.isHidden = false
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(300))
        window.isHidden = true
        return seen
    }

    @Test func theCardNeverCountsAsRoom() async throws {
        #expect(try await rooms(offered: 500, card: 300).last == 500)
        // Taller than the room, as with the keyboard up: still the room, so the card is made to fit it.
        #expect(try await rooms(offered: 200, card: 300).last == 200)
    }

    @Test func aChatUnderAnotherScreenReportsNothing() async throws {
        #expect(try await rooms(offered: 0, card: 300) == [])
    }
}
