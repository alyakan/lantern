import LanternStore
import LanternSync
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// A message's pictures come late, asked of the Mac one by one. Their room is there before they are: none of them moves what
/// someone is reading.
@MainActor
@Suite("The room a message's pictures have", .serialized)
struct ChatPhotoRoomTests {
    @Test(arguments: [1, 2, 3, 4, 5], [DynamicTypeSize.large, .accessibility5])
    func isThereBeforeTheyAre(count: Int, size: DynamicTypeSize) async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let model = Fixture.chat.model(appVersion: "1")
        model.sync.pretend(features: ["messagepictures"])
        let photo = try #require(Fixture.samplePhoto(.systemTeal)).uri

        /// A long chat with one message of `count` pictures near its top, `here` of them on the phone; `lost`: how many of
        /// the first ones the Mac no longer has.
        func chat(_ here: Int, lost: Int = 0) -> ChatView {
            var items: [Item] = (0 ..< 40).map { .assistant(AssistantItem(id: "r\($0)", text: "row number \($0)", streaming: false)) }
            var you = UserItem(id: "u", text: "these", at: nil, sentBy: nil)
            (you.images, you.record) = (count, "0b1c2d3e-0000-4000-8000-000000000001")
            you.thumbs = (0 ..< here).map { "\(photo)#\($0)" }
            if lost > 0 { (you.places, you.gone) = (Array((lost ..< count).prefix(here)), Array(0 ..< lost)) } else if here < count { you.places = Array(0 ..< here) }
            items[2] = .user(you)
            var view = ChatView()
            view.loaded = true
            view.items = items
            return view
        }

        model.sync.pretend(chat(0), for: "b")
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        window.rootViewController = UIHostingController(rootView: ChatScreen(slot: "b").environment(model).environment(\.dynamicTypeSize, size))
        window.isHidden = false
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(900))
        let probe = try #require(all(ScrollFinder.Probe.self, in: window).first, "the chat is drawn")
        let scroll = try #require(sequence(first: probe as UIView, next: \.superview).compactMap { $0 as? UIScrollView }.first)
        // A reader who scrolled up, the message above what they read.
        scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height * 0.6), animated: false)
        try await Task.sleep(for: .milliseconds(500))

        /// Where the lines on screen are.
        func read() -> [String: CGFloat] {
            var lines: [String: CGFloat] = [:]
            for view in all(UITextView.self, in: window) where view.text.hasPrefix("row number") {
                let y = view.convert(view.bounds, to: window).minY.rounded()
                if y > 100, y < 700 { lines[view.text] = y }
            }
            return lines
        }
        let (lines, height) = (read(), scroll.contentSize.height)
        #expect(!lines.isEmpty)
        // Some of them, then all of them, then all but one the Mac no longer has, then none left: the room stays while it is
        // on screen.
        for (here, lost) in [((count + 1) / 2, 0), (count, 0), (count - 1, 1), (0, count)] {
            model.sync.pretend(chat(here, lost: lost), for: "b")
            try await Task.sleep(for: .milliseconds(500))
            let what = "with \(here) of \(count), \(lost) gone,"
            #expect(abs(scroll.contentSize.height - height) < 0.5, "\(what) the chat is \(scroll.contentSize.height) tall, was \(height)")
            #expect(read() == lines, "\(what) the lines read moved")
        }
    }

    /// A chat on screen before the Mac has answered, with none or one of two photos kept: the room is there, and the link
    /// coming, going, and coming back as an old Mac's moves nothing.
    @Test(arguments: [0, 1])
    func staysAsItIsAsTheLinkComesAndGoes(kept: Int) async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let model = Fixture.chat.model(appVersion: "1")
        let photo = try #require(Fixture.samplePhoto(.systemTeal)).uri
        var you = UserItem(id: "u", text: "these", at: nil, sentBy: nil)
        (you.images, you.record) = (2, "0b1c2d3e-0000-4000-8000-000000000001")
        if kept == 1 { (you.thumbs, you.places) = ([photo], [0]) }
        var items: [Item] = (0 ..< 40).map { .assistant(AssistantItem(id: "r\($0)", text: "row number \($0)", streaming: false)) }
        items[2] = .user(you)
        var view = ChatView()
        view.loaded = true
        view.items = items

        model.sync.pretend(features: nil)
        model.sync.pretend(view, for: "b")
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        window.rootViewController = UIHostingController(rootView: ChatScreen(slot: "b").environment(model))
        window.isHidden = false
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(900))
        let probe = try #require(all(ScrollFinder.Probe.self, in: window).first, "the chat is drawn")
        let scroll = try #require(sequence(first: probe as UIView, next: \.superview).compactMap { $0 as? UIScrollView }.first)
        scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height * 0.6), animated: false)
        try await Task.sleep(for: .milliseconds(500))

        func read() -> [String: CGFloat] {
            var lines: [String: CGFloat] = [:]
            for view in all(UITextView.self, in: window) where view.text.hasPrefix("row number") {
                let y = view.convert(view.bounds, to: window).minY.rounded()
                if y > 100, y < 700 { lines[view.text] = y }
            }
            return lines
        }
        let (lines, height) = (read(), scroll.contentSize.height)
        #expect(!lines.isEmpty)
        let waiting: [PhotoTile] = [kept == 1 ? .picture(photo) : .coming, .coming]
        #expect(model.sync.photoTiles(you) == waiting)

        let links: [(String, [String]?)] = [("the link came", ["messagepictures"]), ("it was lost", nil), ("an old Mac answered", ["images"])]
        for (step, (what, features)) in links.enumerated() {
            model.sync.pretend(features: features)
            // Something the screen doesn't show, so it draws again.
            view.seq = step + 1
            model.sync.pretend(view, for: "b")
            try await Task.sleep(for: .milliseconds(500))
            #expect(abs(scroll.contentSize.height - height) < 0.5, "\(what): the chat is \(scroll.contentSize.height) tall, was \(height)")
            #expect(read() == lines, "\(what): the lines read moved")
        }
    }

    /// One photo of three is gone: the two that are here open the viewer, on the one pressed, and it goes through those two.
    @Test func opensOnTheOnePressedAmongTheMessagesPhotos() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let model = Fixture.chat.model(appVersion: "1")
        model.sync.pretend(features: ["messagepictures"])
        var you = UserItem(id: "u", text: "these", at: nil, sentBy: nil)
        (you.images, you.record) = (3, "0b1c2d3e-0000-4000-8000-000000000001")
        you.thumbs = try [UIColor.systemTeal, .systemOrange].map { try #require(Fixture.samplePhoto($0)).uri }
        (you.places, you.gone) = ([1, 2], [0])
        var view = ChatView()
        view.loaded = true
        view.items = [.user(you)]
        model.sync.pretend(view, for: "b")
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ChatScreen(slot: "b").environment(model))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(1200))

        let chat = elements(in: window)
        #expect(chat.contains { $0.accessibilityLabel == "3 photos, 1 missing" }, "\(chat.compactMap(\.accessibilityLabel))")
        let buttons = chat.filter { $0.accessibilityTraits.contains(.button) && $0.accessibilityLabel?.hasPrefix("Photo") == true }
        #expect(buttons.compactMap(\.accessibilityLabel) == ["Photo 2 of 3", "Photo 3 of 3"])

        try #require(buttons.last?.accessibilityActivate() == true, "the photo takes the press")
        try await Task.sleep(for: .milliseconds(1500))
        let viewer = try #require(window.rootViewController?.presentedViewController, "the viewer is up")
        let shown = elements(in: viewer.view).compactMap(\.accessibilityLabel)
        // The second of the two that are here. No other number beside that one, to see or to hear.
        #expect(shown.contains("Picture 2 of 2") && shown.contains("Photo"), "\(shown)")
        #expect(!shown.contains { $0.hasPrefix("Photo ") }, "\(shown)")
        viewer.dismiss(animated: false)
    }

    /// Everything VoiceOver could land on or go through, in order.
    private func elements(in node: NSObject) -> [NSObject] {
        var inside: [Any] = node.accessibilityElements ?? []
        if inside.isEmpty, let view = node as? UIView { inside = view.subviews }
        return (node.accessibilityLabel == nil ? [] : [node]) + inside.flatMap { ($0 as? NSObject).map(elements) ?? [] }
    }

    /// A photo whose file isn't there yet when its tile is first drawn: it comes in once it is, not never.
    @Test func showsAPhotoWrittenAfterItsTile() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: file) }
        var item = UserItem(id: "u", text: "look", at: nil, sentBy: nil)
        (item.images, item.thumbs) = (1, [file.absoluteString])
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 393, height: 400)
        window.rootViewController = UIHostingController(rootView: UserBubble(item: item, showTime: false, now: 0) { _ in }.background(.white))
        window.isHidden = false
        defer { window.isHidden = true }
        /// How much of the window is the photo's plain blue.
        func blue() -> Int {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.preferredRange = .standard
            let shot = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            guard let cg = shot.cgImage else { return 0 }
            var pixels = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
            let into = CGContext(data: &pixels, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4,
                                 space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            into?.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
            return stride(from: 0, to: pixels.count, by: 4).count { pixels[$0] < 60 && pixels[$0 + 1] < 60 && pixels[$0 + 2] > 200 }
        }
        try await Task.sleep(for: .milliseconds(600))
        #expect(blue() == 0)
        let photo = UIGraphicsImageRenderer(size: CGSize(width: 90, height: 200)).image { c in
            UIColor(red: 0, green: 0, blue: 1, alpha: 1).setFill()
            c.fill(CGRect(x: 0, y: 0, width: 90, height: 200))
        }
        try #require(photo.pngData()).write(to: file)
        for _ in 0 ..< 40 where blue() == 0 { try await Task.sleep(for: .milliseconds(200)) }
        // The whole tile, whatever the photo's shape.
        #expect(blue() > 10_000, "\(blue()) of the tile is drawn")
    }

    /// Drawn without anyone saying what goes in the tiles (a chat still starting): the pictures it has are still drawn.
    @Test func isThereForAMessageThatOnlyHasItsPictures() throws {
        let photo = try #require(Fixture.samplePhoto(.systemTeal)).uri
        func height(_ pictures: Int) -> CGFloat {
            var item = UserItem(id: "start-1", text: "look", at: nil, sentBy: nil)
            (item.images, item.thumbs) = (pictures, (0 ..< pictures).map { "\(photo)#\($0)" })
            return UIHostingController(rootView: UserBubble(item: item, showTime: false, now: 0) { _ in })
                .sizeThatFits(in: CGSize(width: 360, height: 10000)).height
        }
        #expect(height(2) - height(0) >= 72, "\(height(2)) with two pictures, \(height(0)) with none")
    }

    private func all<T: UIView>(_: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(T.self, in: $0) }
    }
}
