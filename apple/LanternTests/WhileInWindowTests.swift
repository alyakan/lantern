import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// A chat is followed while its screen is on screen. SwiftUI's `onAppear` and `onDisappear` don't say when that is: on a phone,
/// a chat opened again after going back gets `onDisappear` right after `onAppear` and stays up.
@MainActor
@Suite("Who is on screen")
struct WhileInWindowTests {
    @MainActor
    private final class Heard {
        var said: [String] = []
    }

    private func screen(_ id: String, _ heard: Heard) -> AnyView {
        AnyView(Color.clear.background(WhileInWindow(id: id, came: { heard.said.append("came \($0)") }, left: { heard.said.append("left \($0)") })))
    }

    private func window() throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        return UIWindow(windowScene: scene)
    }

    private func settle(_ window: UIWindow) async throws {
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(300))
    }

    @Test func comesWithItsScreenLeavesWithItAndComesBack() async throws {
        let heard = Heard()
        let window = try window()
        let host = UIHostingController(rootView: screen("a", heard))
        window.rootViewController = host
        window.isHidden = false
        try await settle(window)
        #expect(heard.said == ["came a"])

        window.rootViewController = UIViewController()
        try await settle(window)
        #expect(heard.said == ["came a", "left a"])

        window.rootViewController = host
        try await settle(window)
        #expect(heard.said == ["came a", "left a", "came a"])
        window.isHidden = true
    }

    @Test func saysWhenAnotherChatTakesTheSameScreen() async throws {
        let heard = Heard()
        let window = try window()
        let host = UIHostingController(rootView: screen("a", heard))
        window.rootViewController = host
        window.isHidden = false
        try await settle(window)

        host.rootView = screen("b", heard)
        try await settle(window)
        #expect(heard.said == ["came a", "left a", "came b"])
        window.isHidden = true
    }

    @Test func saysNothingOfAScreenMovedAwayAndBackAtOnce() async throws {
        let heard = Heard()
        let window = try window()
        let host = UIHostingController(rootView: screen("a", heard))
        window.rootViewController = host
        window.isHidden = false
        try await settle(window)

        window.rootViewController = UIViewController()
        window.rootViewController = host
        try await settle(window)
        #expect(heard.said == ["came a"])
        window.isHidden = true
    }
}
