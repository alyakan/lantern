import CoreGraphics
import Foundation
import ImageIO
import LanternLink
import LanternProtocol
import LanternStore
import LanternSync
import Testing
import UniformTypeIdentifiers

/// A made-up picture: two colours, `side` points square.
private func jpeg(_ side: Int, _ shade: CGFloat = 0.4) -> Data {
    let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(red: shade, green: 0.6, blue: 0.3, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: side, height: side))
    context.setFillColor(red: 0.2, green: shade, blue: 0.8, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: side / 2, height: side / 2))
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!, nil)
    CGImageDestinationFinalize(destination)
    return data as Data
}

private func picked(_ n: Int, side: Int = 40) -> PickedImage {
    PickedImage(id: "i\(n)", uri: "file:///caches/i\(n).jpg", data: jpeg(side).base64EncodedString(), mediaType: "image/jpeg", width: side, height: side)
}

private func newFolder() -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("kept-photos-\(UUID().uuidString)", isDirectory: true)
}

private func exists(_ uri: String) -> Bool {
    URL(string: uri).map { FileManager.default.fileExists(atPath: $0.path) } ?? false
}

private func record(_ cid: String, sentAt: Int, files: [String]) -> SentPhotos {
    SentPhotos(clientId: cid, slot: "a", epoch: 1, session: "s1", text: "look", sentAt: sentAt, files: files)
}

/// A phone with a chat ("a") open on a Mac that takes pictures.
@MainActor
private struct Phone {
    let r: Rig

    init(_ folder: URL) async {
        r = Rig(pictures: FilePhotoStore(folder: folder))
        await r.sync.restoreHeld()
        r.sync.onSession(FakeSession(epoch: 1, features: ["images", "sendline"]))
        push(.chats(.init(chats: [chat("a", session: "s1")])))
        await settle()
        r.sync.flush()
    }

    func push(_ message: ServerMessage) {
        r.sync.apply(.pushed(message))
        r.sync.flush()
    }

    /// Sends "look" with two pictures, and the Mac tells of it.
    func send() async {
        await r.sync.send("a", "look", images: [picked(1), picked(2)], clientId: "m-1")
        push(.event(.init(event: .userText(.init(at: 5000, images: 2, sentBy: "phone:m-1", text: "look")), seq: 1, slot: "a")))
        await r.sync.picturesKept()
    }

    /// The chat comes again from its saved history, which names no sender.
    func comesAgain() async {
        push(.reset(.init(done: true, events: [.userText(.init(at: 5600, images: 2, sentBy: nil, text: "look"))], hidden: 0, page: 0, seq: 1, slot: "a")))
        await r.sync.picturesKept()
        r.sync.flush()
    }

    var thumbs: [String] {
        user(r.items().first)?.thumbs ?? []
    }
}

@MainActor
@Suite("Pictures this phone sent, kept on it")
struct KeptPhotosTests {
    @Test func stayWithTheirMessageWhenTheChatIsStartedOver() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Phone(folder)
        await phone.send()
        await phone.comesAgain()
        #expect(phone.thumbs.count == 2 && phone.thumbs.allSatisfy(exists), "\(phone.thumbs)")
        #expect(phone.thumbs.allSatisfy { $0.contains(folder.lastPathComponent) })
    }

    @Test func comeBackAfterTheChatWasLetGo() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Phone(folder)
        await phone.send()
        phone.r.sync.apply(.forget(slot: "a"))
        phone.r.sync.flush()
        #expect(phone.r.items().isEmpty)
        await phone.comesAgain()
        #expect(phone.thumbs.count == 2 && phone.thumbs.allSatisfy(exists), "\(phone.thumbs)")
    }

    @Test func comeBackAfterTheAppWasClosed() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        await (await Phone(folder)).send()
        let again = await Phone(folder)
        await again.comesAgain()
        #expect(again.thumbs.count == 2 && again.thumbs.allSatisfy(exists), "\(again.thumbs)")
    }

    /// The history can come before what is kept has been read.
    @Test func goOnAChatThatCameBeforeTheyWereRead() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        await (await Phone(folder)).send()
        let r = Rig(pictures: FilePhotoStore(folder: folder))
        r.sync.apply(.pushed(.chats(.init(chats: [chat("a", session: "s1")]))))
        r.sync.apply(.pushed(.reset(.init(done: true, events: [.userText(.init(at: 5600, images: 2, sentBy: nil, text: "look"))], hidden: 0, page: 0, seq: 1, slot: "a"))))
        r.sync.flush()
        await r.sync.restoreHeld()
        await r.sync.picturesKept()
        #expect(user(r.items().first)?.thumbs.count == 2)
    }

    @Test func areWipedWhenThePhoneIsUnpairedEvenWhileBeingWritten() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Phone(folder)
        await phone.send()
        #expect((try? FileManager.default.contentsOfDirectory(atPath: folder.path))?.count == 3)
        // A second one is still being written.
        await phone.r.sync.send("a", "more", images: [picked(3, side: 2000)], clientId: "m-2")
        await phone.r.sync.forgetKept()
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        #expect(await FilePhotoStore(folder: folder).load() == [])
    }

    /// A message never told of by the Mac: its history copy shows how many there were, as before.
    @Test func stayOffTheHistorysCopyOfAMessageTheMacNeverToldOf() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Phone(folder)
        await phone.r.sync.send("a", "look", images: [picked(1), picked(2)], clientId: "m-1")
        await phone.comesAgain()
        #expect(phone.thumbs == [] && user(phone.r.items().first)?.images == 2)
    }

    /// Pictures that went to make room leave their message saying how many there were, not blank squares.
    @Test func thatWentToMakeRoomComeOffTheirMessage() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let r = Rig(pictures: FilePhotoStore(folder: folder, limit: 1))
        await r.sync.restoreHeld()
        r.sync.onSession(FakeSession(epoch: 1, features: ["images", "sendline"]))
        r.sync.apply(.pushed(.chats(.init(chats: [chat("a", session: "s1")]))))
        r.sync.flush()
        await settle()
        await r.sync.send("a", "look", images: [picked(1)], clientId: "m-1")
        r.sync.apply(.pushed(.event(.init(event: .userText(.init(at: 5000, images: 1, sentBy: "phone:m-1", text: "look")), seq: 1, slot: "a"))))
        r.sync.flush()
        r.sync.apply(.pushed(.reset(.init(done: true, events: [.userText(.init(at: 5600, images: 1, sentBy: nil, text: "look"))], hidden: 0, page: 0, seq: 1, slot: "a"))))
        r.sync.flush()
        await r.sync.picturesKept()
        #expect(user(r.items().first)?.thumbs.count == 1)
        await r.sync.send("a", "another", images: [picked(2)], clientId: "m-2")
        await r.sync.picturesKept()
        r.sync.flush()
        #expect(user(r.items().first)?.thumbs == [] && user(r.items().first)?.images == 1)
    }

    @Test func ofANewChatLetGoAreLetGoToo() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let r = Rig(pictures: FilePhotoStore(folder: folder))
        await r.sync.restoreHeld()
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "look", images: [picked(1)])
        await r.sync.picturesKept()
        r.sync.dropStart("start-1")
        await r.sync.picturesKept()
        #expect(await FilePhotoStore(folder: folder).load() == [])
    }

    @Test func areSmallCopiesLeftOutOfBackups() async throws {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = FilePhotoStore(folder: folder)
        _ = await store.load()
        #expect(await store.keep(record("m-1", sentAt: 1, files: ["one.jpg"]), pictures: [jpeg(3000)]) == [])
        #expect(await store.load()?.map(\.clientId) == ["m-1"])
        let file = try #require(URL(string: store.uri("one.jpg")))
        let source = try #require(CGImageSourceCreateWithURL(file as CFURL, nil))
        let size = try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        #expect((size[kCGImagePropertyPixelWidth] as? Int ?? .max) <= 1280)
        #expect(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    }

    @Test func theOldestGoFirstAWholeMessageAtATimeWhenThereIsNoRoom() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        // What one picture takes, to make room for three and a bit.
        let probe = FilePhotoStore(folder: folder)
        _ = await probe.load()
        _ = await probe.keep(record("probe", sentAt: 1, files: ["probe.jpg"]), pictures: [jpeg(400)])
        let one = (try? Data(contentsOf: folder.appendingPathComponent("probe.jpg")).count) ?? 0
        #expect(one > 0)
        await probe.forget()

        let store = FilePhotoStore(folder: folder, limit: one * 3 + one / 2)
        _ = await store.load()
        _ = await store.keep(record("m-1", sentAt: 1, files: ["a.jpg", "b.jpg"]), pictures: [jpeg(400), jpeg(400)])
        #expect(await store.keep(record("m-2", sentAt: 2, files: ["c.jpg", "d.jpg"]), pictures: [jpeg(400), jpeg(400)]) == ["m-1"])
        #expect(await store.load()?.map(\.clientId) == ["m-2"])
        #expect(!exists(store.uri("a.jpg")) && !exists(store.uri("b.jpg")) && exists(store.uri("c.jpg")) && exists(store.uri("d.jpg")))
    }

    /// There but not readable (the phone hasn't been unlocked since it started): nothing is written over it.
    @Test func areNotWrittenOverWhenTheyCantBeRead() async throws {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let index = folder.appendingPathComponent("sent.json", isDirectory: true)
        try FileManager.default.createDirectory(at: index, withIntermediateDirectories: true)
        let store = FilePhotoStore(folder: folder)
        #expect(await store.load() == nil)
        #expect(await store.keep(record("m-1", sentAt: 1, files: ["a.jpg"]), pictures: [jpeg(40)]) == nil)
        #expect(FileManager.default.fileExists(atPath: index.path))
    }

    @Test func aListThatMakesNoSenseIsStartedOverAndOneNamingAnotherFolderIsLeftOut() async throws {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("not json".utf8).write(to: folder.appendingPathComponent("sent.json"))
        #expect(await FilePhotoStore(folder: folder).load() == [])
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try JSONEncoder().encode([record("m-1", sentAt: 1, files: ["../sent.json"])]).write(to: folder.appendingPathComponent("sent.json"))
        #expect(await FilePhotoStore(folder: folder).load() == [])
    }
}

/// A phone whose chat came from its history: one message with two pictures, named by the Mac, none of them here.
@MainActor
private struct Reader {
    let r: Rig
    let mac: FakeSession

    static let id = "0b1c2d3e-0000-4000-8000-000000000001"

    /// `connected`: false for a chat on screen before the Mac has answered (`connect()` is its answer).
    init(_ folder: URL, features: [String] = ["messagepictures"], store: (any PhotoStore)? = nil, connected: Bool = true) async {
        r = Rig(pictures: store ?? FilePhotoStore(folder: folder), retryAfter: .milliseconds(5))
        await r.sync.restoreHeld()
        mac = FakeSession(epoch: 1, answers: ["message_picture": json(#"{"media_type":"image/jpeg","data":"\#(jpeg(40).base64EncodedString())"}"#)], features: features)
        if connected { r.sync.onSession(mac) }
        r.sync.apply(.pushed(.chats(.init(chats: [chat("a", session: "s1")]))))
        r.sync.apply(.pushed(.reset(.init(done: true, events: [.userText(.init(at: 5600, images: 2, record: Self.id, sentBy: nil, text: "look"))], hidden: 0, page: 0, seq: 1, slot: "a"))))
        r.sync.flush()
        await settle()
        r.sync.flush()
    }

    func load() async {
        guard let item = user(r.items().first) else { return }
        await r.sync.loadPictures("a", itemId: item.id)
        await r.sync.picturesKept()
        r.sync.flush()
    }

    /// The Mac answers, and what that sets going is done.
    func connect() async {
        r.sync.onSession(mac)
        await settle()
        await r.sync.picturesAsked()
        r.sync.flush()
    }

    var thumbs: [String] { user(r.items().first)?.thumbs ?? [] }
    /// What the message's row draws where its pictures go.
    var tiles: [PhotoTile]? { user(r.items().first).flatMap(r.sync.photoTiles) }
    var asks: [Request] { mac.ops("message_picture") }
    /// Which pictures were asked for, in order.
    var indexes: [Int] { asks.compactMap { if case let .messagePicture(p) = $0 { p.index } else { nil } } }

    /// The Mac answers each picture itself.
    func answers(_ picture: @escaping (Int) throws -> JSONValue?) {
        mac.reply = { request in
            guard case let .messagePicture(p) = request else { return nil }
            return try picture(p.index)
        }
    }
}

@MainActor
@Suite("Pictures asked of the Mac")
struct FetchedPhotosTests {
    @Test func areAskedForOneByOneOnceAndKept() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        await phone.load()
        // Each says how many pictures the message has: a record two were joined into holds more, and its last are these.
        #expect(phone.asks == [.messagePicture(.init(count: 2, index: 0, record: Reader.id, slot: "a")), .messagePicture(.init(count: 2, index: 1, record: Reader.id, slot: "a"))])
        #expect(phone.thumbs.count == 2 && phone.thumbs.allSatisfy(exists), "\(phone.thumbs)")
        await phone.load()
        #expect(phone.asks.count == 2)
        // The next time the app runs, they are here already.
        let again = await Reader(folder)
        #expect(again.thumbs.count == 2 && again.asks.isEmpty, "\(again.thumbs)")
    }

    /// A chat drawn before the Mac has answered keeps the pictures' room, and its row asks only that once.
    @Test func haveTheirRoomAndComeWhenTheMacAnswers() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder, connected: false)
        #expect(phone.tiles == [.coming, .coming], "\(String(describing: phone.tiles))")
        await phone.load()
        #expect(phone.asks.isEmpty && phone.tiles == [.coming, .coming])
        await phone.connect()
        #expect(phone.indexes == [0, 1] && phone.thumbs.count == 2, "\(phone.indexes) \(phone.thumbs)")
    }

    @Test func haveTheRestOfTheirRoomWithOneKeptAndNoMac() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let before = await Reader(folder)
        before.answers { if $0 == 1 { throw LinkError.linkLost("gone") } else { nil } }
        await before.load()
        let phone = await Reader(folder, connected: false)
        #expect(phone.tiles == [.picture(phone.thumbs.first ?? ""), .coming], "\(String(describing: phone.tiles))")
        await phone.load()
        await phone.connect()
        #expect(phone.indexes == [1] && phone.thumbs.count == 2, "\(phone.indexes)")
    }

    /// The count says it only once a Mac has said it can't send them, or they are all gone.
    @Test func sayHowManyForAMacThatCantSendThemOrWhenAllAreGone() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let old = await Reader(folder, features: ["images"], connected: false)
        #expect(old.tiles == [.coming, .coming])
        await old.load()
        await old.connect()
        #expect(old.asks.isEmpty && old.tiles == nil, "\(String(describing: old.tiles))")

        let first = await Reader(folder)
        first.answers { _ in JSONValue.null }
        await first.load()
        let after = await Reader(folder, connected: false)
        #expect(after.tiles == nil, "\(String(describing: after.tiles))")
    }

    @Test func keepTheirRoomWhileTheLinkIsLost() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.fail["message_picture"] = LinkError.linkLost("gone")
        await phone.load()
        #expect(phone.tiles == [.coming, .coming])
        phone.mac.fail = [:]
        await phone.connect()
        #expect(phone.thumbs.count == 2, "\(phone.indexes)")
    }

    /// Mid-turn the Mac has not written a queued message down yet, however often a turn ends.
    @Test(arguments: [ChatStatus.working, .needsYou])
    func areNotGivenUpOnWhileTheChatWorks(status: ChatStatus) async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.r.sync.apply(.pushed(.chats(.init(chats: [chat("a", status: status, session: "s1")]))))
        phone.mac.fail["message_picture"] = gone
        await phone.load()
        for _ in 0 ..< 4 { await turnEnds(phone) }
        #expect(phone.tiles == [.coming, .coming], "\(String(describing: phone.tiles))")
        phone.mac.fail = [:]
        await turnEnds(phone)
        #expect(phone.thumbs.count == 2, "\(phone.asks.count)")
    }

    @Test func areNotAskedOfAMacThatDoesntSayItHasThem() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder, features: ["images"])
        await phone.load()
        #expect(phone.asks.isEmpty && phone.thumbs.isEmpty)
    }

    /// The chat's turn ended (by then the Mac has written the message down).
    private func turnEnds(_ phone: Reader) async {
        phone.r.sync.onPushed(.event(.init(event: .turnDone(.init(contextWindow: nil, durationMs: 1, isError: false, result: nil)), seq: 2, slot: "a")))
        await settle()
        await phone.r.sync.picturesAsked()
        phone.r.sync.flush()
    }

    private let gone = LinkError.mac("Those pictures aren't in this chat's transcript.")

    /// The Mac hasn't the message (yet): asked once more shortly, then again when the chat's turn ends.
    @Test func thatTheMacHasntYetAreAskedAgainWhenTheTurnEnds() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.fail["message_picture"] = gone
        await phone.load()
        #expect(phone.thumbs.isEmpty && user(phone.r.items().first)?.images == 2 && phone.asks.count == 2)
        await phone.load()
        #expect(phone.asks.count == 2)
        phone.mac.fail = [:]
        await turnEnds(phone)
        #expect(phone.thumbs.count == 2 && phone.asks.count == 4, "\(phone.thumbs) \(phone.asks.count)")
    }

    /// The Mac hasn't written it down yet, or is busy with other things: asked again shortly.
    @Test func comeAfterAFailureThatPasses() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.failOnce["message_picture"] = gone
        await phone.load()
        #expect(phone.thumbs.count == 2 && phone.asks.count == 3)
    }

    @Test func areAskedAgainOnTheNextConnection() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.fail["message_picture"] = gone
        await phone.load()
        phone.mac.fail = [:]
        phone.r.sync.onSession(phone.mac)
        await settle()
        await phone.r.sync.picturesAsked()
        phone.r.sync.flush()
        #expect(phone.thumbs.count == 2 && phone.asks.count == 4)
    }

    /// Bytes that don't read as a picture would be a blank square: the count stays.
    @Test func thatArentPicturesLeaveTheCount() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.answers["message_picture"] = json(#"{"media_type":"image/jpeg","data":"bm90IGEgcGljdHVyZQ=="}"#)
        await phone.load()
        #expect(phone.thumbs.isEmpty && user(phone.r.items().first)?.images == 2)
        #expect(await FilePhotoStore(folder: folder).load() == [])
        // They would be no better next time.
        await turnEnds(phone)
        await phone.load()
        #expect(phone.asks.count == 2, "\(phone.indexes)")
    }

    @Test func thatCantBeKeptAreNotFetchedAgain() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        // As on a phone with a full disk: nothing is kept.
        let phone = await Reader(folder, store: NoPhotos())
        await phone.load()
        await turnEnds(phone)
        await phone.load()
        #expect(phone.indexes == [0, 1] && phone.thumbs.isEmpty, "\(phone.indexes)")
    }

    @Test func thatCameStayWhenTheMacSaysAnotherIsGone() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.answers { $0 == 0 ? JSONValue.null : nil }
        await phone.load()
        // The one that came is shown; the message still says it had two.
        #expect(phone.thumbs.count == 1 && phone.thumbs.allSatisfy(exists), "\(phone.thumbs)")
        #expect(user(phone.r.items().first)?.images == 2)
        await turnEnds(phone)
        phone.r.sync.onSession(phone.mac)
        await settle()
        await phone.load()
        #expect(phone.indexes == [0, 1], "\(phone.indexes)")
        // The next time the app runs, too.
        let again = await Reader(folder)
        #expect(again.thumbs.count == 1 && again.asks.isEmpty, "\(again.thumbs)")
    }

    @Test func thatAreAllGoneAreNotAskedForAgain() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.answers { _ in JSONValue.null }
        await phone.load()
        await turnEnds(phone)
        await phone.load()
        #expect(phone.indexes == [0, 1] && phone.thumbs.isEmpty, "\(phone.indexes)")
    }

    @Test func thatCameAreNotFetchedAgainWhenTheLinkDropsPartWay() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        var down = true
        phone.answers { if $0 == 1, down { throw LinkError.linkLost("gone") } else { nil } }
        await phone.load()
        // The one that came shows while the other is still on its way.
        #expect(phone.thumbs.count == 1 && phone.tiles == [.picture(phone.thumbs[0]), .coming], "\(String(describing: phone.tiles))")
        down = false
        await turnEnds(phone)
        #expect(phone.indexes == [0, 1, 1, 1], "\(phone.indexes)")
        #expect(phone.thumbs.count == 2 && phone.thumbs.allSatisfy(exists), "\(phone.thumbs)")
    }

    @Test func thatAreGoneAreNotAskedForAgainWhenTheLinkDrops() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        var down = true
        phone.answers { if $0 == 0 { JSONValue.null } else if down { throw LinkError.linkLost("gone") } else { nil } }
        await phone.load()
        down = false
        await turnEnds(phone)
        #expect(phone.indexes == [0, 1, 1, 1], "\(phone.indexes)")
        #expect(phone.thumbs.count == 1, "\(phone.thumbs)")
    }

    /// An error may pass: after three goes what came is shown, the rest given up on, and asked for again after a restart.
    @Test func thatTheMacKeepsSayingNoToAreGivenUpForThisRunOnly() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.answers { if $0 == 1 { throw LinkError.mac("busy") } else { nil } }
        await phone.load()
        #expect(phone.thumbs.count == 1)
        for _ in 0 ..< 4 { await turnEnds(phone) }
        #expect(phone.indexes == [0, 1, 1, 1, 1, 1, 1], "\(phone.indexes)")
        #expect(phone.tiles == [.picture(phone.thumbs[0]), .missing], "\(String(describing: phone.tiles))")

        let restarted = await Reader(folder)
        #expect(restarted.tiles == [.picture(restarted.thumbs.first ?? ""), .coming], "\(String(describing: restarted.tiles))")
        await restarted.load()
        #expect(restarted.indexes == [1], "only the one it lacks: \(restarted.indexes)")
        #expect(restarted.thumbs.count == 2 && restarted.thumbs.allSatisfy(exists), "\(restarted.thumbs)")
    }

    @Test func noneOfWhichCameAreLeftToTheCountAndAskedForAfterARestart() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.fail["message_picture"] = gone
        await phone.load()
        for _ in 0 ..< 3 { await turnEnds(phone) }
        #expect(phone.tiles == nil && phone.thumbs.isEmpty)

        let restarted = await Reader(folder)
        await restarted.load()
        #expect(restarted.indexes == [0, 1] && restarted.thumbs.count == 2, "\(restarted.indexes)")
    }

    @Test func theMacNoLongerHasStayKnownAfterARestart() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.answers { $0 == 0 ? JSONValue.null : nil }
        await phone.load()
        #expect(phone.tiles == [.missing, .picture(phone.thumbs.first ?? "")], "\(String(describing: phone.tiles))")

        let restarted = await Reader(folder)
        #expect(restarted.tiles == [.missing, .picture(restarted.thumbs.first ?? "")], "\(String(describing: restarted.tiles))")
        await restarted.load()
        #expect(restarted.asks.isEmpty)
    }

    /// Every one of them gone: the count says it, from the first draw after a restart too.
    @Test func theMacHasNoneOfAreLeftToTheCountAfterARestartToo() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.answers { _ in JSONValue.null }
        #expect(phone.tiles == [.coming, .coming])
        await phone.load()
        #expect(phone.tiles == nil)

        let restarted = await Reader(folder)
        #expect(restarted.tiles == nil, "\(String(describing: restarted.tiles))")
        await restarted.load()
        #expect(restarted.asks.isEmpty)
    }

    @Test func haveNoRoomWhereTheMacCannotBeAskedForThem() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder, features: [])
        #expect(phone.tiles == nil)
    }

    /// Fetching them again would let another message's go, and so round and round.
    @Test func letGoToMakeRoomAreNotAskedForAgainThisRun() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder, store: FilePhotoStore(folder: folder, limit: 1))
        await phone.load()
        #expect(phone.thumbs.count == 2)
        await phone.r.sync.send("a", "more", images: [picked(3)], clientId: "m-2")
        await phone.r.sync.picturesKept()
        phone.r.sync.flush()
        #expect(phone.thumbs.isEmpty && phone.tiles == nil, "\(String(describing: phone.tiles))")
        await phone.load()
        #expect(phone.indexes == [0, 1], "\(phone.indexes)")
    }

    /// The list as the app has written it so far, with none of what is new in it: it still reads.
    @Test func keptBeforeTheseWereWrittenDownStillRead() async throws {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try jpeg(40).write(to: folder.appendingPathComponent("one.jpg"))
        let list = #"[{"clientId":"m-1","slot":"a","epoch":1,"session":"s1","text":"look","sentAt":5600,"at":5600,"record":"r","files":["one.jpg"]}]"#
        try Data(list.utf8).write(to: folder.appendingPathComponent("sent.json"))
        let records = await FilePhotoStore(folder: folder).load()
        #expect(records?.map(\.files) == [["one.jpg"]])
        #expect(FileManager.default.fileExists(atPath: folder.appendingPathComponent("one.jpg").path))
    }

    @Test func areGivenUpAfterTheMacHasSaidNoThreeTimesOverButNeverForALostLink() async {
        let folder = newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = await Reader(folder)
        phone.mac.fail["message_picture"] = gone
        await phone.load()
        for _ in 0 ..< 4 { await turnEnds(phone) }
        await phone.load()
        #expect(phone.asks.count == 6, "\(phone.indexes)")

        let other = newFolder()
        defer { try? FileManager.default.removeItem(at: other) }
        let second = await Reader(other)
        second.mac.fail["message_picture"] = LinkError.linkLost("gone")
        await second.load()
        for _ in 0 ..< 4 { await turnEnds(second) }
        #expect(second.asks.count == 10, "\(second.indexes)")
        second.mac.fail = [:]
        await turnEnds(second)
        #expect(second.thumbs.count == 2, "\(second.thumbs)")
    }
}
