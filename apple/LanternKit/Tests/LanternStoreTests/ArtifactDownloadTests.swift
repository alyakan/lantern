import Foundation
import LanternLink
import LanternProtocol
@testable import LanternStore
import LanternView
import Testing

/// A Mac's artifact, served in pieces of `size` bytes as the real one does: from where it is asked, or from the start when the
/// words are no longer the ones asked about.
@MainActor
private final class MacPage {
    var words: String
    var version = "v1"
    let size: Int
    var asked: [(from: Int, version: String?)] = []
    /// Run before the ask of that number (from 1) is answered: it may throw, or change the words.
    var before: [Int: () throws -> Void] = [:]

    init(_ words: String, size: Int = 7) {
        self.words = words
        self.size = size
    }

    var source: ArtifactSource {
        ArtifactSource(pieces: true, piece: { from, version in
            self.asked.append((from, version))
            try self.before[self.asked.count]?()
            let all = Array(self.words.utf8)
            let from = version == self.version ? from : 0
            var end = min(from + self.size, all.count)
            while end < all.count, all[end] & 0xC0 == 0x80 { end -= 1 }
            return RemoteArtifactPiece(next: end, text: String(decoding: all[from ..< end], as: UTF8.self), total: all.count, version: self.version)
        }, whole: {
            Issue.record("a Mac that sends pieces is never asked for the whole")
            return ""
        })
    }

    func change(to words: String, as version: String) {
        self.words = words
        self.version = version
    }
}

private func text(_ url: URL?) -> String? {
    url.flatMap { try? String(contentsOf: $0, encoding: .utf8) }
}

private let page = "<p>été 😀 \u{FEFF}é€ and some more words to make several pieces of it</p>"
/// What a page for the web view has before the artifact.
private let head = artifactPageHead(css: ":root{}")

/// The disk has no room: as writing a file says it.
private let noRoom = NSError(domain: NSCocoaErrorDomain, code: NSFileWriteOutOfSpaceError)

extension ArtifactDownload {
    /// Writes fail as on a full disk from the write of that number (from 1) on, until `room` is made again.
    fileprivate func fillTheDisk(atWrite n: Int) {
        var writes = 0
        let write = write
        self.write = { bytes, at, file in
            writes += 1
            if writes >= n { throw noRoom }
            try write(bytes, at, file)
        }
    }

    fileprivate func makeRoom() {
        write = ArtifactDownload.writing
    }
}

private func files(beside file: URL?) -> [String] {
    file.flatMap { try? FileManager.default.contentsOfDirectory(atPath: $0.deletingLastPathComponent().path) } ?? []
}

@MainActor
@Suite struct ArtifactDownloadTests {
    @Test func bringsThePiecesTogetherIntoAFile() async {
        let mac = MacPage(page)
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1")
        #expect(text(d.file) == page)
        #expect(d.problem == nil && !d.isFetching)
        #expect(d.received == page.utf8.count && d.total == page.utf8.count)
        #expect(mac.asked.count > 5)
        #expect(mac.asked.first?.from == 0 && mac.asked.first?.version == nil)
        #expect(mac.asked.dropFirst().allSatisfy { $0.from > 0 && $0.version == "v1" })
    }

    @Test func aDroppedConnectionCarriesOnFromThePieceItHad() async {
        let mac = MacPage(page)
        mac.before[3] = { throw LinkError.linkLost("gone") }
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1")
        #expect(d.problem == "Your Mac isn't connected right now.")
        #expect(d.file == nil && !d.isFetching)
        let had = d.received
        #expect(had > 0)
        await d.fetch(mac.source, stamp: "1")
        let resumed = mac.asked.dropFirst(3).first
        #expect(resumed?.from == had && resumed?.version == "v1")
        #expect(text(d.file) == page)
        #expect(d.problem == nil)
    }

    @Test func startsOverOnWordsThatChangedMidway() async {
        let mac = MacPage(page)
        let new = String(page.reversed())
        mac.before[3] = { mac.change(to: new, as: "v2") }
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1")
        #expect(text(d.file) == new)
        #expect(d.problem == nil)
    }

    @Test func givesUpOnAPageThatKeepsChanging() async {
        let mac = MacPage(page)
        for n in 2 ... 40 { mac.before[n] = { mac.change(to: page, as: "v\(n)") } }
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1")
        #expect(d.file == nil)
        #expect(d.problem == "It keeps changing on your Mac. Try again once Claude has finished writing it.")
        #expect(mac.asked.count == 5)
    }

    @Test func leavingStopsTheAsking() async {
        let mac = MacPage(page)
        let d = ArtifactDownload()
        var task: Task<Void, Never>?
        mac.before[2] = { task?.cancel() }
        task = Task { await d.fetch(mac.source, stamp: "1") }
        await task?.value
        #expect(mac.asked.count == 2)
        #expect(d.file == nil && d.problem == nil && !d.isFetching)
    }

    @Test func aPieceThatDoesntFitIsNotBelieved() async {
        let d = ArtifactDownload()
        let source = ArtifactSource(pieces: true, piece: { _, _ in RemoteArtifactPiece(next: 9, text: "ab", total: 20, version: "v") }, whole: { "" })
        await d.fetch(source, stamp: "1")
        #expect(d.file == nil && d.problem == "That artifact didn't come through.")
    }

    @Test func aFetchedPageIsNotAskedForAgainUntilItIsWrittenAgain() async {
        let mac = MacPage(page)
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1")
        let first = d.file
        let asked = mac.asked.count
        await d.fetch(mac.source, stamp: "1")
        #expect(mac.asked.count == asked && d.file == first)
        mac.change(to: "new words", as: "v2")
        await d.fetch(mac.source, stamp: "2")
        #expect(text(d.file) == "new words")
        #expect(first.map { !FileManager.default.fileExists(atPath: $0.path) } == true)
    }

    /// One copy of a page: the policy and colours go first, the pieces straight after them, and that file is what is drawn.
    @Test func aPageIsOneFileWithThePolicyBeforeItsWords() async {
        var folder: URL?
        do {
            let mac = MacPage(page)
            let d = ArtifactDownload()
            await d.fetch(mac.source, stamp: "1", head: head)
            #expect(text(d.file) == head + page)
            #expect(d.file?.pathExtension == "html")
            #expect(files(beside: d.file).count == 1)
            #expect(d.received == page.utf8.count && d.total == page.utf8.count)
            folder = d.file?.deletingLastPathComponent()
        }
        await settle()
        #expect(folder.map { !FileManager.default.fileExists(atPath: $0.path) } == true)
    }

    @Test func aPageStartedOverKeepsItsPolicy() async {
        let mac = MacPage(page)
        let new = String(page.reversed())
        mac.before[3] = { mac.change(to: new, as: "v2") }
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1", head: head)
        #expect(text(d.file) == head + new)
        #expect(files(beside: d.file).count == 1)
    }

    @Test func aPageFromAnOldMacHasThePolicyToo() async {
        let d = ArtifactDownload()
        await d.fetch(ArtifactSource(pieces: false, piece: { _, _ in throw noRoom }, whole: { page }), stamp: "1", head: head)
        #expect(text(d.file) == head + page)
        #expect(d.received == page.utf8.count && d.total == page.utf8.count)
    }

    @Test func aFullDiskIsSaidAndTryAgainCarriesOnWithWhatIsThere() async {
        let mac = MacPage(page)
        let d = ArtifactDownload(device: "iPad")
        // The head, two pieces, and then no room.
        d.fillTheDisk(atWrite: 4)
        await d.fetch(mac.source, stamp: "1", head: head)
        #expect(d.problem == "Not enough room on this iPad to open it.")
        #expect(d.file == nil && !d.isFetching)
        let had = d.received, asked = mac.asked.count
        #expect(had > 0 && asked == 3)
        d.makeRoom()
        await d.fetch(mac.source, stamp: "1", head: head)
        #expect(mac.asked.dropFirst(asked).first?.from == had)
        #expect(text(d.file) == head + page)
        #expect(d.problem == nil)
    }

    @Test func noRoomForEvenTheHeadAsksTheMacForNothing() async {
        let mac = MacPage(page)
        let d = ArtifactDownload()
        d.fillTheDisk(atWrite: 1)
        await d.fetch(mac.source, stamp: "1", head: head)
        #expect(d.problem == "Not enough room on this phone to open it.")
        #expect(d.file == nil && mac.asked.isEmpty)
        d.makeRoom()
        await d.fetch(mac.source, stamp: "1", head: head)
        #expect(text(d.file) == head + page)
    }

    @Test func aFullDiskIsKnownHoweverItIsSaid() async {
        let full = NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
        let wrapped = NSError(domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError, userInfo: [NSUnderlyingErrorKey: full])
        for error in [noRoom, full, wrapped, NSError(domain: NSPOSIXErrorDomain, code: Int(EDQUOT))] {
            let d = ArtifactDownload()
            d.write = { _, _, _ in throw error }
            await d.fetch(MacPage(page).source, stamp: "1")
            #expect(d.problem == "Not enough room on this phone to open it.", "\(error)")
        }
        let d = ArtifactDownload()
        d.write = { _, _, _ in throw NSError(domain: NSPOSIXErrorDomain, code: Int(EACCES)) }
        await d.fetch(MacPage(page).source, stamp: "1")
        #expect(d.problem == "Couldn't open it. Try again.")
    }

    @Test func aNewMacIsAskedInPiecesAndAnOldOneForTheWhole() async {
        let new = Rig()
        let piece = json(##"{"next":5,"text":"# All","total":5,"version":"v"}"##)
        let s = FakeSession(epoch: 1, answers: ["artifact_piece": piece], features: ["artifacts", "artifactpieces"])
        new.sync.onSession(s)
        let d = ArtifactDownload()
        await d.fetch(new.sync.artifactSource("a", "notes.md"), stamp: "1")
        #expect(text(d.file) == "# All")
        #expect(s.ops("artifact_piece") == [.artifactPiece(.init(from: 0, name: "notes.md", slot: "a"))])
        #expect(s.ops("artifact_read").isEmpty)
        // The first piece waits while the Mac cleans the whole page.
        #expect(s.waits.last == Sync.firstPieceWait)

        let old = Rig()
        let o = FakeSession(epoch: 1, answers: ["artifact_read": .string("# Old")], features: ["artifacts"])
        old.sync.onSession(o)
        let e = ArtifactDownload()
        await e.fetch(old.sync.artifactSource("a", "notes.md"), stamp: "1")
        #expect(text(e.file) == "# Old")
        #expect(o.ops("artifact_piece").isEmpty)
    }

    @Test func aMacsRefusalIsSaidInItsWords() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 1, fail: ["artifact_read": "That artifact is too big to show."], features: ["artifacts"]))
        let d = ArtifactDownload()
        await d.fetch(r.sync.artifactSource("a", "notes.md"), stamp: "1")
        #expect(d.problem == "That artifact is too big to show.")
    }
}
