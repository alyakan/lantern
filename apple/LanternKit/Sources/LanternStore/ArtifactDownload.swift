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

/// Whether writing failed for want of room, however that was said.
nonisolated private func outOfRoom(_ error: any Error) -> Bool {
    let e = error as NSError
    if e.domain == NSPOSIXErrorDomain, e.code == Int(ENOSPC) || e.code == Int(EDQUOT) { return true }
    if e.domain == NSCocoaErrorDomain, e.code == NSFileWriteOutOfSpaceError { return true }
    return (e.userInfo[NSUnderlyingErrorKey] as? any Error).map(outOfRoom) ?? false
}

/// One artifact's words brought from the Mac into a file. In pieces, each asked for once the last is here, so the run can be
/// stopped between any two (leaving the page cancels it) and taken up again where it was: after a dropped connection, a full
/// disk, or Try again. Words the Mac changed midway start it over, a few times. A page's file begins with its policy and colours
/// and is the one the web view draws, so there is only ever one copy. Everything it writes goes when it does.
@Observable
public final class ArtifactDownload {
    /// The words as last brought whole, after a page's head when there is one: nil until the first time.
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
    /// Where in `partial` the words begin: after the head.
    @ObservationIgnored private var start: UInt64 = 0
    /// The Mac's mark of the words the pieces so far came from.
    @ObservationIgnored private var version: String?
    @ObservationIgnored private var restarts = 0
    @ObservationIgnored private var run = 0
    @ObservationIgnored private var files = 0
    /// How a file is written (see `writing`); a test's full disk goes here.
    @ObservationIgnored var write: (Data, UInt64, URL) throws -> Void = ArtifactDownload.writing
    /// What this is called where the app speaks of it: "phone", or "iPad".
    private let device: String

    /// Puts `bytes` into the file from `offset` on, and cuts off what was there after them.
    nonisolated static func writing(_ bytes: Data, at offset: UInt64, of file: URL) throws {
        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        try handle.truncate(atOffset: offset)
        try handle.seek(toOffset: offset)
        try handle.write(contentsOf: bytes)
    }

    public init(device: String = "phone") {
        self.device = device
    }

    /// Removes what an app that was killed left behind. At launch, before any download.
    public static func clearLeftovers() {
        try? FileManager.default.removeItem(at: ScratchFolder.root)
    }

    /// Brings the artifact the listing marks `stamp` (nothing to do when it is here), from where an earlier run of the same
    /// got to. `head` is what a page has before its words (see artifactPageHead); words with none stay as they are. Returns when
    /// it is all here, when it can't go on (`problem`), or when its task is cancelled.
    public func fetch(_ source: ArtifactSource, stamp: String, head: String? = nil) async {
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
                try startOver(for: stamp, head: head)
            }
            if !source.pieces {
                let text = try await source.whole()
                guard wanted(), let partial else { return }
                let bytes = Data(text.utf8)
                try write(bytes, start, partial)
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
                        try startOver(for: stamp, head: head)
                        throw SyncError("It keeps changing on your Mac. Try again once Claude has finished writing it.")
                    }
                    received = 0
                }
                let bytes = Data(piece.text.utf8)
                guard piece.next == received + bytes.count, piece.next <= piece.total, !bytes.isEmpty || piece.next == piece.total else {
                    try startOver(for: stamp, head: head)
                    throw SyncError("That artifact didn't come through.")
                }
                try write(bytes, start + UInt64(received), partial)
                version = piece.version
                (received, total) = (piece.next, piece.total)
            } while received < total
            finish(stamp)
        } catch {
            guard wanted() else { return }
            problem = outOfRoom(error) ? "Not enough room on this \(device) to open it." : artifactProblem(error)
        }
    }

    private func startOver(for stamp: String, head: String?) throws {
        let folder = try scratch ?? ScratchFolder()
        scratch = folder
        if let partial { try? FileManager.default.removeItem(at: partial) }
        partial = nil
        (received, total) = (0, 0)
        files += 1
        // A page goes by its name: the web view takes a file for what its ending says.
        let url = folder.url.appending(path: head == nil ? "words-\(files)" : "page-\(files).html")
        let bytes = Data((head ?? "").utf8)
        do {
            try Data().write(to: url)
            try write(bytes, 0, url)
        } catch {
            try? FileManager.default.removeItem(at: url)
            throw error
        }
        partial = url
        start = UInt64(bytes.count)
        want = stamp
        version = nil
        restarts = 0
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
}
