import LanternDesign
import LanternProtocol
import LanternStore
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
        // As a download writes it: the policy and colours, the words straight after them, and no end of its own.
        try Data((artifactPageHead(css: sheetPageVariables()) + words).utf8).write(to: page)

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

    /// A sheet's page asks the app for the pictures beside it, and for nothing else: not the web, not a file.
    @Test func itsPicturesComeFromTheAppAndNothingElseDoes() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "page-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData { context in
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
        try picture.write(to: folder.appending(path: "beside.png"))
        var asked: [String] = []
        let source = PagePictureSource { name, from, _, width in
            asked.append(name)
            #expect(width >= 1200)
            // One that never arrives: the page is drawn all the same.
            if name == "slow.png" { try await Task.sleep(for: .seconds(3600)) }
            guard name != "gone.png" else { throw SyncError("That picture is gone.") }
            // In two pieces.
            let end = from == 0 ? picture.count / 2 : picture.count
            return RemoteArtifactPicture(data: picture[from ..< end].base64EncodedString(), mediaType: "image/png", next: end, total: picture.count, version: "v")
        }
        let page = folder.appending(path: "page.html")
        let words = """
        <img id="a" src="lantern-picture://p/maps/a%20b.png"><img id="gone" src="lantern-picture://p/gone.png" alt="the old one">
        <img id="beside" src="beside.png"><img id="web" src="http://127.0.0.1:9/x.png"><img id="other" src="lantern-picture://q/x.png">
        <img src="lantern-picture://p/slow.png">
        """
        try Data((artifactPageHead(css: sheetPageVariables(), pictures: true) + words).utf8).write(to: page)

        var drawn = false
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ArtifactPage(file: page, pictures: source, drawn: { drawn = true }, lost: {}))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        for _ in 0 ..< 100 where !drawn { try await Task.sleep(for: .milliseconds(100)) }
        #expect(drawn)
        let web = try #require(webView(in: window))
        func width(_ id: String) async throws -> Int? { try await web.evaluateJavaScript("document.getElementById('\(id)').naturalWidth") as? Int }
        for _ in 0 ..< 50 where try await width("a") == 0 { try await Task.sleep(for: .milliseconds(100)) }
        #expect(try await width("a").map { $0 > 0 } == true)
        for id in ["gone", "beside", "web", "other"] { #expect(try await width(id) == 0, "\(id)") }
        #expect(asked.sorted() == ["gone.png", "maps/a b.png", "maps/a b.png", "slow.png"])
    }

    /// An <img> that says its own size is drawn at it, as on the Mac: the Mac's rules and the page's own head give way. The
    /// rules are written here as the Mac writes them (artifact_pictures.rs `defuse_pictures`).
    @Test func aPicturesOwnSizeWinsBeforeItComesAndAfter() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "page-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 80, height: 40), format: format).pngData { context in
            context.fill(CGRect(x: 0, y: 0, width: 80, height: 40))
        }
        let (gate, open) = AsyncStream.makeStream(of: Void.self)
        var comes = false
        let source = PagePictureSource { _, _, _, _ in
            if !comes { for await _ in gate where comes { break } }
            return RemoteArtifactPicture(data: picture.base64EncodedString(), mediaType: "image/png", next: picture.count, total: picture.count, version: "v")
        }
        let link = "lantern-picture://p/a.png"
        let words = """
        <style>:where(img[src="\(link)"]){aspect-ratio:auto 80/40}:where(img[src="\(link)"]:not([width]):not([height])){width:80px;object-fit:contain}</style>
        <style>img{display:block}.w{width:50px}</style>
        <div style="width:300px"><img id="none" src="\(link)"><img id="w48" width="48" src="\(link)"><img id="all" width="100%" src="\(link)">
        <img id="h24" height="24" src="\(link)"><img id="both" width="60" height="30" src="\(link)"><img id="css" class="w" src="\(link)">
        <img id="inline" style="width:30px" src="\(link)"></div>
        """
        // As the Mac's tab draws them, which has no style of the phone's own.
        let wanted = ["none": [80, 40], "w48": [48, 24], "all": [300, 150], "h24": [48, 24], "both": [60, 30], "css": [50, 25], "inline": [30, 15]]
        let page = folder.appending(path: "page.html")
        try Data((artifactPageHead(css: sheetPageVariables(), pictures: true) + words).utf8).write(to: page)

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        var drawn = false
        window.rootViewController = UIHostingController(rootView: ArtifactPage(file: page, pictures: source, drawn: { drawn = true }, lost: {}))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        for _ in 0 ..< 100 where !drawn { try await Task.sleep(for: .milliseconds(100)) }
        #expect(drawn)
        let web = try #require(webView(in: window))

        func sizes() async throws -> [String: [Int]] {
            let js = "JSON.stringify(Object.fromEntries(Array.from(document.images, i => [i.id, [Math.round(i.getBoundingClientRect().width), Math.round(i.getBoundingClientRect().height)]])))"
            let said = try await web.evaluateJavaScript(js) as? String ?? "{}"
            return try JSONDecoder().decode([String: [Int]].self, from: Data(said.utf8))
        }
        for _ in 0 ..< 100 where try await sizes().count != 7 { try await Task.sleep(for: .milliseconds(100)) }
        try await Task.sleep(for: .milliseconds(500))
        let before = try await sizes()
        for (id, size) in wanted { #expect(before[id] == size, "\(id) before it came") }

        comes = true
        open.finish()
        let in_ = "Array.from(document.images).filter(i => i.naturalWidth > 0).length"
        for _ in 0 ..< 100 where (try await web.evaluateJavaScript(in_) as? Int) != 7 { try await Task.sleep(for: .milliseconds(100)) }
        let after = try await sizes()
        for (id, size) in wanted { #expect(after[id] == size, "\(id) once it came") }
    }

    /// The colours of both appearances are in the file, so the page follows the phone without being written or drawn again.
    @Test func itsGroundIsTheSheetsAndFollowsTheAppearance() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "page-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let page = folder.appending(path: "page.html")
        try Data((artifactPageHead(css: sheetPageVariables()) + "<p>words</p>").utf8).write(to: page)

        var drawn = 0
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .light
        window.rootViewController = UIHostingController(rootView: ArtifactPage(file: page, drawn: { drawn += 1 }, lost: {}))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        for _ in 0 ..< 100 where drawn == 0 { try await Task.sleep(for: .milliseconds(100)) }
        let web = try #require(webView(in: window))
        let ground = "getComputedStyle(document.body).backgroundColor"
        #expect(try await web.evaluateJavaScript(ground) as? String == "rgb(255, 255, 255)")
        window.overrideUserInterfaceStyle = .dark
        try await Task.sleep(for: .seconds(1))
        #expect(try await web.evaluateJavaScript(ground) as? String == "rgb(38, 38, 40)")
        #expect(drawn == 1)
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
