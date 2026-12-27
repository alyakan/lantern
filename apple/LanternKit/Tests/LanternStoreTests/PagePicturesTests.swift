import Foundation
import LanternLink
import LanternProtocol
@testable import LanternStore
import Testing

/// A Mac that answers a picture's pieces only when the test says.
@MainActor
private final class MacPictures {
    var asked: [(name: String, from: Int, version: String?, width: Int)] = []
    private var waiting: [String: CheckedContinuation<RemoteArtifactPicture, any Error>] = [:]

    var source: PagePictureSource {
        PagePictureSource { name, from, version, width in
            self.asked.append((name, from, version, width))
            return try await withCheckedThrowingContinuation { self.waiting[name] = $0 }
        }
    }

    var names: [String] { asked.map(\.name) }

    func give(_ name: String, _ bytes: String, next: Int, total: Int, version: String = "v1", type: String = "image/png") async {
        waiting.removeValue(forKey: name)?.resume(returning: RemoteArtifactPicture(data: Data(bytes.utf8).base64EncodedString(), mediaType: type, next: next, total: total, version: version))
        await settle()
    }

    func refuse(_ name: String, _ error: any Error) async {
        waiting.removeValue(forKey: name)?.resume(throwing: error)
        await settle()
    }
}

/// What the web view was told of one picture.
@MainActor
private final class Shown: PagePictureSink {
    var said: [String] = []
    var bytes = Data()
    func begin(type: String, length: Int) { said.append("begin \(type) \(length)") }
    func take(_ data: Data) {
        said.append("take \(data.count)")
        bytes.append(data)
    }

    func end() { said.append("end") }
    func fail() { said.append("fail") }
}

@MainActor
private final class Page {
    let mac = MacPictures()
    /// How many times a picture waited before asking again.
    var waits = 0
    lazy var loader = PagePictures(source: mac.source, wait: { [unowned self] in self.waits += 1 })
    var shown: [String: Shown] = [:]
    private var tasks: [String: NSObject] = [:]

    func id(_ name: String) -> ObjectIdentifier {
        let task = tasks[name] ?? NSObject()
        tasks[name] = task
        return ObjectIdentifier(task)
    }

    func load(_ names: String...) async {
        for name in names {
            let sink = Shown()
            shown[name] = sink
            loader.load(name, width: 1200, id: id(name), into: sink)
        }
        await settle()
    }
}

@MainActor
struct PagePicturesTests {
    @Test func picturesAreAskedAFewAtATimeInThePagesOrder() async {
        let page = Page()
        await page.load("a.png", "b.png", "c.png", "d.png", "e.png")
        #expect(PagePictures.atOnce == 3)
        #expect(page.mac.names == ["a.png", "b.png", "c.png"])
        #expect(page.mac.asked.first?.width == 1200)
        await page.mac.give("b.png", "x", next: 1, total: 1)
        #expect(page.mac.names == ["a.png", "b.png", "c.png", "d.png"])
        await page.mac.refuse("a.png", LinkError.mac("That picture is gone."))
        #expect(page.mac.names == ["a.png", "b.png", "c.png", "d.png", "e.png"])
        #expect(page.shown["a.png"]?.said == ["fail"])
    }

    @Test func aPicturesPiecesReachTheViewAsTheyComeAndThenItEnds() async {
        let page = Page()
        await page.load("a.png")
        await page.mac.give("a.png", "hello", next: 5, total: 8)
        #expect(page.shown["a.png"]?.said == ["begin image/png 8", "take 5"])
        await page.mac.give("a.png", "you", next: 8, total: 8)
        #expect(page.shown["a.png"]?.said == ["begin image/png 8", "take 5", "take 3", "end"])
        #expect(page.shown["a.png"]?.bytes == Data("helloyou".utf8))
        #expect(page.mac.asked.map(\.from) == [0, 5])
        #expect(page.mac.asked.map(\.version) == [nil, "v1"])
    }

    @Test func aDroppedConnectionIsCarriedOnFromWhereThePictureGot() async {
        let page = Page()
        await page.load("a.png")
        await page.mac.give("a.png", "hello", next: 5, total: 8)
        for error in [LinkError.linkLost("gone") as any Error, LinkError.noReply, LinkError.unreachable("x"), TransportError.closed("x"), LinkError.mac("Your Mac is still reading. Try again.")] {
            await page.mac.refuse("a.png", error)
        }
        #expect(page.waits == 5)
        #expect(page.mac.asked.map(\.from) == [0, 5, 5, 5, 5, 5, 5])
        await page.mac.give("a.png", "you", next: 8, total: 8)
        #expect(page.shown["a.png"]?.bytes == Data("helloyou".utf8))
        #expect(page.shown["a.png"]?.said.last == "end")
    }

    @Test func aPictureThatChangedMidwayOrCameWrongFails() async {
        let page = Page()
        await page.load("changed.png")
        await page.mac.give("changed.png", "hello", next: 5, total: 8)
        await page.mac.give("changed.png", "you", next: 8, total: 8, version: "v2")
        #expect(page.shown["changed.png"]?.said == ["begin image/png 8", "take 5", "fail"])

        for (name, next, total, type) in [("short.png", 4, 8, "image/png"), ("long.png", 5, 3, "image/png"), ("page.png", 5, 5, "text/html")] {
            await page.load(name)
            await page.mac.give(name, "hello", next: next, total: total, type: type)
            #expect(page.shown[name]?.said == ["fail"], "\(name)")
        }
        await page.load("empty.png")
        await page.mac.give("empty.png", "", next: 0, total: 8)
        #expect(page.shown["empty.png"]?.said == ["fail"], "a piece of nothing would be asked for for ever")
    }

    @Test func aStoppedPictureSaysNothingMoreAndItsPlaceIsTaken() async {
        let page = Page()
        await page.load("a.png", "b.png", "c.png", "d.png", "e.png")
        page.loader.stop(page.id("a.png"))
        // One waiting its turn is never asked for.
        page.loader.stop(page.id("d.png"))
        await settle()
        #expect(page.mac.names == ["a.png", "b.png", "c.png", "e.png"])
        await page.mac.give("a.png", "x", next: 1, total: 1)
        #expect(page.shown["a.png"]?.said == [])

        page.loader.stopAll()
        await page.mac.give("b.png", "x", next: 1, total: 2)
        await page.mac.refuse("c.png", LinkError.linkLost("gone"))
        #expect(page.shown["b.png"]?.said == [])
        #expect(page.shown["c.png"]?.said == [])
        #expect(page.mac.names.count == 4)
        #expect(page.waits == 0)
    }

    /// A web view's request that was stopped must not be touched again, also when its picture was waiting to ask once more.
    @Test func aPictureStoppedWhileItWaitsToAskAgainSaysNothing() async {
        let mac = MacPictures()
        let loader = PagePictures(source: mac.source, wait: { try await Task.sleep(for: .seconds(3600)) })
        let one = NSObject(), two = NSObject()
        let shown = (Shown(), Shown())
        loader.load("a.png", width: 1200, id: ObjectIdentifier(one), into: shown.0)
        loader.load("b.png", width: 1200, id: ObjectIdentifier(two), into: shown.1)
        await settle()
        await mac.refuse("a.png", LinkError.linkLost("gone"))
        await mac.refuse("b.png", LinkError.linkLost("gone"))
        loader.stop(ObjectIdentifier(one))
        await settle()
        loader.stopAll()
        await settle()
        #expect(shown.0.said == [])
        #expect(shown.1.said == [])
    }

    @Test func onlyAMacThatListsPicturesIsAskedForThemAndToldThePageMayLinkThem() async throws {
        let piece = json(##"{"data":"aGk=","media_type":"image/png","next":2,"total":2,"version":"v"}"##)
        let words = json(##"{"next":5,"text":"# All","total":5,"version":"v"}"##)
        let new = Rig()
        let s = FakeSession(epoch: 1, answers: ["artifact_piece": words, "artifact_picture": piece], features: ["artifacts", "artifactpieces", "artifactpictures"])
        new.sync.onSession(s)
        let got = try await new.sync.pictureSource("a").piece("maps/before.png", 0, nil, 2358)
        #expect(got.mediaType == "image/png")
        #expect(s.ops("artifact_picture") == [.artifactPicture(.init(from: 0, name: "maps/before.png", slot: "a", width: 2358))])
        _ = try await new.sync.artifactSource("a", "page.html").piece(0, nil)
        #expect(s.ops("artifact_piece") == [.artifactPiece(.init(from: 0, name: "page.html", pictures: true, slot: "a"))])

        let old = Rig()
        let o = FakeSession(epoch: 1, answers: ["artifact_piece": words], features: ["artifacts", "artifactpieces"])
        old.sync.onSession(o)
        _ = try await old.sync.artifactSource("a", "page.html").piece(0, nil)
        #expect(o.ops("artifact_piece") == [.artifactPiece(.init(from: 0, name: "page.html", slot: "a"))])
        await #expect(throws: SyncError.self) { try await old.sync.pictureSource("a").piece("x.png", 0, nil, 1200) }
        #expect(o.ops("artifact_picture").isEmpty)
    }
}
