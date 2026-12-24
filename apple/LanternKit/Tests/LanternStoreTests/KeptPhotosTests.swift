import CoreGraphics
import Foundation
import ImageIO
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
