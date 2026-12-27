import LanternView
import SwiftUI
import Testing
import UIKit
import WebKit
@testable import Lantern

/// A big artifact's page is drawn from a file, so it must be as sealed as one drawn from its text: its own scripts don't run,
/// nothing beside it on the disk loads, and nothing takes the web view anywhere else.
@Suite("An artifact's page, drawn from its file", .serialized)
@MainActor struct ArtifactPageTests {
    private func webView(in view: UIView) -> WKWebView? {
        (view as? WKWebView) ?? view.subviews.lazy.compactMap { webView(in: $0) }.first
    }

    @Test func nothingInItRunsOrReadsOrLeaves() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "page-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        // What a page might reach for: a picture and another page lying beside it.
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData { context in
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
        try picture.write(to: folder.appending(path: "beside.png"))
        try Data("<h1>beside</h1>".utf8).write(to: folder.appending(path: "beside.html"))
        let page = folder.appending(path: "page.html")
        let words = """
        <title>as written</title><h1>Report</h1><script>document.title = "ran"</script>
        <img id="picture" src="beside.png"><a id="link" href="beside.html">beside</a>
        <meta http-equiv="refresh" content="0;url=beside.html">
        """
        try Data(artifactDocument(words, css: ":root{}").utf8).write(to: page)

        var drawn = false
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ArtifactPage(file: page, drawn: { drawn = true }, lost: {}))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        for _ in 0 ..< 100 where !drawn { try await Task.sleep(for: .milliseconds(100)) }
        #expect(drawn)
        let web = try #require(webView(in: window))
        // The app's own questions still run with the page's scripts off.
        _ = try await web.evaluateJavaScript("document.getElementById('link').click(); 0")
        try await Task.sleep(for: .seconds(1))
        #expect(web.url?.lastPathComponent == "page.html")
        #expect(try await web.evaluateJavaScript("document.title") as? String == "as written")
        #expect(try await web.evaluateJavaScript("document.getElementById('picture').naturalWidth") as? Int == 0)
    }

    /// iOS also ends a web view's process while the app is in the background, which says nothing about the page.
    @Test func aWebProcessThatDiesOnceIsDrawnAgainAndTwiceRunningIsTooMuch() {
        let keeper = ArtifactPage.Guard(pictured: nil)
        var lost = 0
        keeper.lost = { lost += 1 }
        let web = WKWebView()
        keeper.webViewWebContentProcessDidTerminate(web)
        #expect(lost == 0)
        keeper.webViewWebContentProcessDidTerminate(web)
        #expect(lost == 1)
    }

    @Test func aPageThatKeepsDyingAfterAWhileIsGivenUpOnToo() {
        let keeper = ArtifactPage.Guard(pictured: nil)
        var now = ContinuousClock.now
        keeper.clock = { now }
        var lost = 0
        keeper.lost = { lost += 1 }
        let web = WKWebView()
        for _ in 1 ... 3 {
            keeper.webViewWebContentProcessDidTerminate(web)
            now += .seconds(120)
        }
        #expect(lost == 0)
        keeper.webViewWebContentProcessDidTerminate(web)
        #expect(lost == 1)
    }
}
