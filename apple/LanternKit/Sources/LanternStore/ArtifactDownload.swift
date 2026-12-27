import Foundation
import LanternProtocol
import LanternView
import Observation

/// Where one artifact's words come from (see Sync.artifactSource): pieces of them, when the Mac sends those, or all at once.
public struct ArtifactSource {
    public var pieces: Bool
    public var piece: (_ from: Int, _ version: String?) async throws -> RemoteArtifactPiece
    public var whole: () async throws -> String

    public init(pieces: Bool, piece: @escaping (_ from: Int, _ version: String?) async throws -> RemoteArtifactPiece, whole: @escaping () async throws -> String) {
        self.pieces = pieces
        self.piece = piece
        self.whole = whole
    }
}

/// A folder of one download's own among the temporary files, gone with it.
nonisolated private final class ScratchFolder: Sendable {
    /// All of them: emptied when the app starts, for what a killed app left behind.
    static var root: URL { FileManager.default.temporaryDirectory.appending(path: "artifacts", directoryHint: .isDirectory) }
    let url: URL

    init() throws {
        url = Self.root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

/// The page file for the web view: the policy and colours, the words as the Mac sent them, the end. Copied a part at a time.
nonisolated private func writeArtifactPage(words: URL, css: String, to page: URL) throws {
    let ends = artifactPageEnds(css: css)
    try Data(ends.head.utf8).write(to: page)
    let out = try FileHandle(forWritingTo: page), source = try FileHandle(forReadingFrom: words)
    defer {
        try? out.close()
        try? source.close()
    }
    try out.seekToEnd()
    while let part = try source.read(upToCount: 1 << 20), !part.isEmpty { try out.write(contentsOf: part) }
    try out.write(contentsOf: Data(ends.tail.utf8))
}

/// One artifact's words brought from the Mac into a file. In pieces, each asked for once the last is here, so the run can be
/// stopped between any two (leaving the page cancels it) and taken up again where it was: after a dropped connection, or Try
/// again. Words the Mac changed midway start it over, a few times. Everything it writes goes when it does.
@Observable
public final class ArtifactDownload {
    /// The words as last brought whole: nil until the first time.
    public private(set) var file: URL?
    /// What is on its way: the bytes here and in all (0 until the Mac has said).
    public private(set) var received = 0
    public private(set) var total = 0
    public private(set) var isFetching = false
    /// Why the last run stopped short, in words for the user.
    public private(set) var problem: String?

    /// How many times in a row words that changed midway are started over.
    private static let mostRestarts = 3

    @ObservationIgnored private var scratch: ScratchFolder?
    /// The listing's mark of what `file` holds, and of what `partial` is being filled with.
    @ObservationIgnored private var have: String?
    @ObservationIgnored private var want: String?
    @ObservationIgnored private var partial: URL?
    /// The Mac's mark of the words the pieces so far came from.
    @ObservationIgnored private var version: String?
    @ObservationIgnored private var restarts = 0
    @ObservationIgnored private var run = 0
    @ObservationIgnored private var files = 0
    @ObservationIgnored private var made: (words: URL, css: String, page: URL)?
    /// The page being written now, so that asking for it again waits for it.
    @ObservationIgnored private var making: (words: URL, css: String, page: URL, task: Task<URL?, Never>)?

    public init() {}

    /// Removes what an app that was killed left behind. At launch, before any download.
    public static func clearLeftovers() {
        try? FileManager.default.removeItem(at: ScratchFolder.root)
    }

    /// Brings the artifact the listing marks `stamp` (nothing to do when it is here), from where an earlier run of the same
    /// got to. Returns when it is all here, when it can't go on (`problem`), or when its task is cancelled.
    public func fetch(_ source: ArtifactSource, stamp: String) async {
        run += 1
        let mine = run
        problem = nil
        if have == stamp, file != nil {
            isFetching = false
            return
        }
        isFetching = true
        defer { if mine == run { isFetching = false } }
        /// Still the run that is wanted: not left, and no newer one.
        func wanted() -> Bool { mine == run && !Task.isCancelled }
        do {
            if want != stamp || partial == nil {
                try startOver(for: stamp)
            }
            if !source.pieces {
                let text = try await source.whole()
                guard wanted(), let partial else { return }
                let bytes = Data(text.utf8)
                try bytes.write(to: partial)
                (received, total) = (bytes.count, bytes.count)
                return finish(stamp)
            }
            repeat {
                guard wanted() else { return }
                let piece = try await source.piece(received, version)
                guard wanted(), let partial else { return }
                if let version, piece.version != version {
                    restarts += 1
                    if restarts > Self.mostRestarts {
                        try startOver(for: stamp)
                        throw SyncError("It keeps changing on your Mac. Try again once Claude has finished writing it.")
                    }
                    received = 0
                }
                let bytes = Data(piece.text.utf8)
                guard piece.next == received + bytes.count, piece.next <= piece.total, !bytes.isEmpty || piece.next == piece.total else {
                    try startOver(for: stamp)
                    throw SyncError("That artifact didn't come through.")
                }
                let handle = try FileHandle(forWritingTo: partial)
                defer { try? handle.close() }
                try handle.truncate(atOffset: UInt64(received))
                try handle.seek(toOffset: UInt64(received))
                try handle.write(contentsOf: bytes)
                version = piece.version
                (received, total) = (piece.next, piece.total)
            } while received < total
            finish(stamp)
        } catch {
            guard wanted() else { return }
            problem = artifactProblem(error)
        }
    }

    private func startOver(for stamp: String) throws {
        let folder = try scratch ?? ScratchFolder()
        scratch = folder
        if let partial { try? FileManager.default.removeItem(at: partial) }
        files += 1
        let url = folder.url.appending(path: "words-\(files)")
        try Data().write(to: url)
        partial = url
        want = stamp
        version = nil
        restarts = 0
        (received, total) = (0, 0)
    }

    private func finish(_ stamp: String) {
        if let file { try? FileManager.default.removeItem(at: file) }
        file = partial
        have = stamp
        partial = nil
        want = nil
        version = nil
        restarts = 0
    }

    /// The words as a page for the web view, in a file beside them, made again for other colours. Nil before the words are
    /// here, and for colours that others replaced while it was being written.
    public func page(css: String) async -> URL? {
        guard let words = file, let scratch else { return nil }
        if let making, making.words == words, making.css == css { return await making.task.value }
        // Anything else being written is not wanted any more: it must not take the place of what is shown.
        making = nil
        if let made, made.words == words, made.css == css { return made.page }
        files += 1
        let page = scratch.url.appending(path: "page-\(files).html")
        let task = Task { [weak self] () -> URL? in
            let written: Void? = try? await Task.detached { try writeArtifactPage(words: words, css: css, to: page) }.value
            guard let self, self.making?.page == page else {
                try? FileManager.default.removeItem(at: page)
                return nil
            }
            self.making = nil
            guard written != nil else {
                try? FileManager.default.removeItem(at: page)
                return nil
            }
            if let old = self.made?.page { try? FileManager.default.removeItem(at: old) }
            self.made = (words, css, page)
            return page
        }
        making = (words, css, page, task)
        return await task.value
    }
}
