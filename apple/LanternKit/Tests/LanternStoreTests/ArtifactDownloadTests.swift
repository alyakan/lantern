import Foundation
import LanternLink
import LanternProtocol
import LanternStore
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

    @Test func thePageFileIsTheSamePageAsBeforeAndGoesWithTheDownload() async {
        var folder: URL?
        do {
            let mac = MacPage(page, size: 1000)
            let d = ArtifactDownload()
            await d.fetch(mac.source, stamp: "1")
            let file = await d.page(css: ":root{--text:red}")
            #expect(text(file) == artifactDocument(page, css: ":root{--text:red}"))
            let dark = await d.page(css: ":root{--text:blue}")
            #expect(text(dark) == artifactDocument(page, css: ":root{--text:blue}"))
            #expect(dark != file)
            folder = dark?.deletingLastPathComponent()
        }
        await settle()
        #expect(folder.map { !FileManager.default.fileExists(atPath: $0.path) } == true)
    }

    /// The screen can appear, go and appear again while a big page is still being written.
    @Test func askingForThePageAgainWhileItIsWrittenWritesItOnce() async {
        let mac = MacPage(String(repeating: "<p>words</p>", count: 200_000), size: 1 << 20)
        let d = ArtifactDownload()
        await d.fetch(mac.source, stamp: "1")
        async let first = d.page(css: ":root{}")
        async let second = d.page(css: ":root{}")
        let (a, b) = await (first, second)
        #expect(a != nil && a == b)
        #expect(a.map { FileManager.default.fileExists(atPath: $0.path) } == true)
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
